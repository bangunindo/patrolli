// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import bulkDeleteHandler from '@@/server/api/hosts/bulk-delete.post'
import bulkUpdateHandler from '@@/server/api/hosts/bulk-update.post'
import * as authRefreshService from '@@/server/services/auth-refresh.service'
import * as clusterService from '@@/server/services/cluster.service'
import { BULK_BATCH_SIZE, BULK_CLUSTER_CONCURRENCY } from '@@/shared/constants/bulk.constant'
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

describe('BFF POST /api/hosts/bulk-update & /api/hosts/bulk-delete', () => {
	const clusterAlpha = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }
	const clusterBeta = { name: 'Beta', clientPath: '/beta', url: 'http://beta' }

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
	})

	it('rejects empty items and items exceeding BULK_BATCH_SIZE with 400', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await bulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		const tooMany = Array.from({ length: BULK_BATCH_SIZE + 1 }, (_, i) => ({
			host_id: `h-${i}`
		}))
		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: tooMany })
		const overLimitRes = await bulkUpdateHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(overLimitRes.success).toBe(false)
		expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
	})

	it('enforces max BULK_CLUSTER_CONCURRENCY concurrent upstream calls per cluster', async () => {
		const event = {} as any
		const items = Array.from({ length: 12 }, (_, i) => ({
			host_id: `h-${i}`,
			cluster_url: '/alpha'
		}))
		vi.mocked(h3.readBody).mockResolvedValueOnce({ items })

		let inFlight = 0
		let peakInFlight = 0

		vi.mocked(clusterService.forwardToCluster).mockImplementation(async () => {
			inFlight++
			peakInFlight = Math.max(peakInFlight, inFlight)
			await new Promise((resolve) => setTimeout(resolve, 10))
			inFlight--
			return { status: 200, headers: new Headers(), data: { success: true } }
		})

		const res = await bulkDeleteHandler(event)

		expect(peakInFlight).toBeGreaterThan(1)
		expect(peakInFlight).toBeLessThanOrEqual(BULK_CLUSTER_CONCURRENCY)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toHaveLength(12)
		expect(res.data?.failed).toHaveLength(0)
	})

	it('routes multi-cluster items, isolates unknown clusters, and captures partial upstream failures', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{
					host_id: 'h-1',
					name: 'web-1',
					adm_status: 0,
					labels: { env: 'prod' },
					cluster_url: '/alpha'
				},
				{
					host_id: 'h-2',
					name: 'web-2',
					adm_status: 0,
					labels: {},
					cluster_url: '/beta'
				},
				{
					host_id: 'h-3',
					name: 'web-3',
					adm_status: 0,
					labels: {},
					cluster_url: '/unknown'
				}
			]
		})

		vi.mocked(clusterService.forwardToCluster).mockImplementation(async (cluster, path) => {
			if (cluster.clientPath === '/alpha') {
				return { status: 200, headers: new Headers(), data: { success: true } }
			}
			return {
				status: 500,
				headers: new Headers(),
				data: { success: false, error: { detail: `Failed on ${path}` } }
			}
		})

		const res = await bulkUpdateHandler(event)

		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterAlpha,
			'/api/v1/hosts/h-1',
			expect.objectContaining({
				method: 'PUT',
				body: { name: 'web-1', adm_status: 0, labels: { env: 'prod' } }
			})
		)
		expect(res.data?.succeeded).toEqual([{ host_id: 'h-1', cluster_url: '/alpha' }])
		expect(res.data?.failed).toEqual(
			expect.arrayContaining([
				{ host_id: 'h-2', cluster_url: '/beta', error: 'Failed on /api/v1/hosts/h-2' },
				{
					host_id: 'h-3',
					cluster_url: '/unknown',
					error: 'Cluster not found or unauthorized'
				}
			])
		)
	})

	it('delegates upstream calls through executeSingleClusterRequestWithAuthRetry and pre-resolves headers once', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ host_id: 'h-1', cluster_url: '/alpha' },
				{ host_id: 'h-2', cluster_url: '/beta' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 200,
			headers: new Headers(),
			data: { success: true }
		})

		await bulkDeleteHandler(event)

		expect(authRefreshService.resolveEffectiveRequestHeaders).toHaveBeenCalledTimes(1)
		expect(authRefreshService.executeSingleClusterRequestWithAuthRetry).toHaveBeenCalledTimes(2)
	})

	it('rejects missing cluster_url in multi-cluster mode and allows it in single-cluster mode', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ host_id: 'h-1' }]
		})

		const multiRes = await bulkDeleteHandler(event)
		expect(multiRes.data?.succeeded).toEqual([])
		expect(multiRes.data?.failed).toEqual([
			{ host_id: 'h-1', error: 'Cluster target is required in multi-cluster mode' }
		])
		expect(clusterService.forwardToCluster).not.toHaveBeenCalled()

		vi.mocked(clusterService.getClustersConfig).mockReturnValueOnce([clusterAlpha] as any)
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ host_id: 'h-2' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 200,
			headers: new Headers(),
			data: { success: true }
		})

		const singleRes = await bulkDeleteHandler(event)
		expect(singleRes.data?.succeeded).toEqual([{ host_id: 'h-2', cluster_url: '/alpha' }])
		expect(singleRes.data?.failed).toEqual([])
	})

	it('returns HTTP 401 when all upstream calls fail with 401, and preserves 200 on partial 401', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ host_id: 'h-1', cluster_url: '/alpha' },
				{ host_id: 'h-2', cluster_url: '/beta' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 401,
			headers: new Headers(),
			data: { success: false, error: { detail: 'Session expired' } }
		})

		const allUnauthorizedRes = await bulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
		expect(allUnauthorizedRes).toEqual({
			status_code: 401,
			success: false,
			error: {
				title: 'Unauthorized',
				detail: 'Session expired'
			}
		})

		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ host_id: 'h-1', cluster_url: '/alpha' },
				{ host_id: 'h-2', cluster_url: '/beta' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockImplementation(async (cluster) => {
			if (cluster.clientPath === '/alpha') {
				return { status: 200, headers: new Headers(), data: { success: true } }
			}
			return {
				status: 401,
				headers: new Headers(),
				data: { success: false, error: { detail: 'Beta unauthorized' } }
			}
		})

		const partialRes = await bulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 200)
		expect(partialRes.success).toBe(true)
		expect(partialRes.data?.succeeded).toEqual([{ host_id: 'h-1', cluster_url: '/alpha' }])
		expect(partialRes.data?.failed).toEqual([
			{ host_id: 'h-2', cluster_url: '/beta', error: 'Beta unauthorized' }
		])
	})

	it('rejects non-object labels in bulk-update without forwarding upstream', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{
					host_id: 'h-1',
					name: 'web-1',
					adm_status: 1,
					labels: ['invalid'],
					cluster_url: '/alpha'
				},
				{
					host_id: 'h-2',
					name: 'web-2',
					adm_status: 1,
					labels: null,
					cluster_url: '/alpha'
				}
			]
		})

		const res = await bulkUpdateHandler(event)
		expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
		expect(res.data?.succeeded).toEqual([])
		expect(res.data?.failed).toEqual([
			{ host_id: 'h-1', cluster_url: '/alpha', error: 'Invalid labels' },
			{ host_id: 'h-2', cluster_url: '/alpha', error: 'Invalid labels' }
		])
	})

	it('deduplicates duplicate host_id entries per cluster by processing the first and failing duplicates', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ host_id: 'h-1', cluster_url: '/alpha' },
				{ host_id: 'h-1', cluster_url: '/alpha' },
				{ host_id: 'h-1', cluster_url: '/beta' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 200,
			headers: new Headers(),
			data: { success: true }
		})

		const res = await bulkDeleteHandler(event)

		expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(2)
		expect(res.data?.succeeded).toEqual([
			{ host_id: 'h-1', cluster_url: '/alpha' },
			{ host_id: 'h-1', cluster_url: '/beta' }
		])
		expect(res.data?.failed).toEqual([
			{ host_id: 'h-1', cluster_url: '/alpha', error: 'Duplicate host_id in request' }
		])
	})

	it('rejects dot-segment host_id values (. and ..) without forwarding upstream', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ host_id: '.', cluster_url: '/alpha' },
				{ host_id: '..', cluster_url: '/alpha' }
			]
		})

		const res = await bulkDeleteHandler(event)

		expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
		expect(res.data?.succeeded).toEqual([])
		expect(res.data?.failed).toEqual([
			{ host_id: '.', cluster_url: '/alpha', error: 'Invalid host_id' },
			{ host_id: '..', cluster_url: '/alpha', error: 'Invalid host_id' }
		])
	})
})
