// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import bulkDeleteHandler from '@@/server/api/lookup-tables/bulk-delete.post'
import bulkStatusHandler from '@@/server/api/lookup-tables/bulk-status.post'
import * as clusterService from '@@/server/services/cluster.service'
import * as h3 from 'h3'

vi.mock('@@/server/services/cluster.service', async () => {
	const actual = await vi.importActual<typeof import('@@/server/services/cluster.service')>(
		'@@/server/services/cluster.service'
	)
	return {
		...actual,
		getClustersConfig: vi.fn(),
		forwardToCluster: vi.fn()
	}
})

vi.mock('@@/server/services/auth-refresh.service', () => ({
	resolveEffectiveRequestHeaders: vi.fn(async (_event, reqHeaders) => reqHeaders),
	executeSingleClusterRequestWithAuthRetry: vi.fn(async (_event, opts) => {
		const result = await opts.execute(opts.item, opts.reqHeaders)
		return { result, effectiveHeaders: opts.reqHeaders }
	})
}))

vi.mock('h3', () => ({
	defineEventHandler: (fn: any) => fn,
	getRequestHeaders: vi.fn(() => ({})),
	readBody: vi.fn(),
	setResponseStatus: vi.fn()
}))

describe('BFF Bulk Endpoints for Lookup Tables', () => {
	const event = {} as any
	const clusterAlpha = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }
	const clusterBeta = { name: 'Beta', clientPath: '/beta', url: 'http://beta' }

	const statusItem = (overrides: Record<string, unknown> = {}) => ({
		lookup_table_id: 'lt-1',
		name: 'Routers',
		source: { type: 'processor', columns: [{ name: 'ip' }] },
		key: { type: 'hash', key_columns: ['ip'] },
		labels: { zone: 'dmz' },
		adm_status: 1,
		cluster_url: '/beta',
		...overrides
	})

	const mockUpstream = (status: number, data: unknown) =>
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({ status, data } as any)

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.forwardToCluster).mockReset()
		vi.mocked(h3.getRequestHeaders).mockReturnValue({})
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
	})

	describe('bulk-status', () => {
		it('sends the full definition to the owning cluster and drops unknown fields', async () => {
			mockUpstream(200, { success: true, data: {} })
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [statusItem({ last_updated: '2026-12-28T00:00:00Z', cluster_name: 'Beta' })]
			})

			const res = await bulkStatusHandler(event)

			expect(res.data?.succeeded).toEqual([{ lookup_table_id: 'lt-1', cluster_url: '/beta' }])
			expect(res.data?.failed).toEqual([])
			expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(1)
			const [cluster, path, options] = vi.mocked(clusterService.forwardToCluster).mock
				.calls[0]!
			expect(cluster).toEqual(clusterBeta)
			expect(path).toBe('/api/v1/lookup-tables/lt-1')
			expect(options.method).toBe('PUT')
			// Strict equality: core rejects unknown fields such as cluster_url
			expect(options.body).toStrictEqual({
				name: 'Routers',
				source: { type: 'processor', columns: [{ name: 'ip' }] },
				key: { type: 'hash', key_columns: ['ip'] },
				adm_status: 1,
				labels: { zone: 'dmz' }
			})
		})

		it('sends null when the lookup table has no labels', async () => {
			mockUpstream(200, { success: true, data: {} })
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [statusItem({ labels: undefined })]
			})

			await bulkStatusHandler(event)

			const options = vi.mocked(clusterService.forwardToCluster).mock.calls[0]![2]
			expect(options.body.labels).toBeNull()
		})

		it.each([
			['adm_status', { adm_status: 2 }, 'Invalid adm_status'],
			['blank name', { name: '  ' }, 'Lookup table name cannot be empty'],
			['missing source', { source: undefined }, 'Invalid lookup table source'],
			['array source', { source: [] }, 'Invalid lookup table source'],
			['null key', { key: null }, 'Invalid lookup table key']
		])('rejects an item with invalid %s without calling core', async (_label, bad, error) => {
			vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [statusItem(bad)] })

			const res = await bulkStatusHandler(event)

			expect(res.data?.succeeded).toEqual([])
			expect(res.data?.failed).toEqual([
				{ lookup_table_id: 'lt-1', cluster_url: '/beta', error }
			])
			expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
		})

		it('reports a core conflict per item while the others succeed', async () => {
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [statusItem(), statusItem({ lookup_table_id: 'lt-2' })]
			})
			vi.mocked(clusterService.forwardToCluster).mockImplementation(async (_c, path) =>
				path.endsWith('/lt-2')
					? ({
							status: 409,
							data: {
								success: false,
								error: { detail: 'A BGP listener can only feed one lookup table' }
							}
						} as any)
					: ({ status: 200, data: { success: true } } as any)
			)

			const res = await bulkStatusHandler(event)

			expect(res.data?.succeeded).toEqual([{ lookup_table_id: 'lt-1', cluster_url: '/beta' }])
			expect(res.data?.failed).toEqual([
				{
					lookup_table_id: 'lt-2',
					cluster_url: '/beta',
					error: 'A BGP listener can only feed one lookup table'
				}
			])
		})

		it('rejects an empty request', async () => {
			vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })

			const res = await bulkStatusHandler(event)

			expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
			expect(res.success).toBe(false)
		})
	})

	describe('bulk-delete', () => {
		it('treats the empty 204 from core as success on every cluster', async () => {
			mockUpstream(204, '')
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [
					{ lookup_table_id: 'lt-1', cluster_url: '/alpha' },
					{ lookup_table_id: 'lt/2', cluster_url: '/beta' }
				]
			})

			const res = await bulkDeleteHandler(event)

			expect(res.data?.failed).toEqual([])
			expect(res.data?.succeeded).toHaveLength(2)
			expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
				clusterAlpha,
				'/api/v1/lookup-tables/lt-1',
				expect.objectContaining({ method: 'DELETE' })
			)
			expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
				clusterBeta,
				'/api/v1/lookup-tables/lt%2F2',
				expect.objectContaining({ method: 'DELETE' })
			)
		})

		it('reports the core error when a lookup table is not found', async () => {
			mockUpstream(404, { success: false, error: { detail: 'Lookup table not found' } })
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [{ lookup_table_id: 'lt-1', cluster_url: '/alpha' }]
			})

			const res = await bulkDeleteHandler(event)

			expect(res.data?.failed).toEqual([
				{
					lookup_table_id: 'lt-1',
					cluster_url: '/alpha',
					error: 'Lookup table not found'
				}
			])
		})

		it('answers 401 when core rejects every item as unauthorized', async () => {
			mockUpstream(401, { success: false, error: { detail: 'Unauthorized' } })
			vi.mocked(h3.readBody).mockResolvedValueOnce({
				items: [{ lookup_table_id: 'lt-1', cluster_url: '/alpha' }]
			})

			const res = await bulkDeleteHandler(event)

			expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
			expect(res.success).toBe(false)
		})
	})
})
