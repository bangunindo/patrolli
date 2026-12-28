// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import pipelinesBulkDeleteHandler from '@@/server/api/pipelines/bulk-delete.post'
import pipelinesBulkUpdateHandler from '@@/server/api/pipelines/bulk-update.post'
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

describe('BFF Bulk Endpoints for Pipelines', () => {
	const clusterAlpha = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }
	const clusterBeta = { name: 'Beta', clientPath: '/beta', url: 'http://beta' }

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
	})

	it('validates empty items and invalid adm_status in bulk-update', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await pipelinesBulkUpdateHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ pipeline_id: 'pipe-1', adm_status: 9, cluster_url: '/alpha' }]
		})
		const invalidRes = await pipelinesBulkUpdateHandler(event)
		expect(invalidRes.success).toBe(true)
		expect(invalidRes.data?.succeeded).toEqual([])
		expect(invalidRes.data?.failed).toEqual([
			{ pipeline_id: 'pipe-1', cluster_url: '/alpha', error: 'Invalid adm_status' }
		])
	})

	it('fetches pipeline detail and sends PUT with preserved fields and force=true', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ pipeline_id: 'pipe-1', adm_status: 0, cluster_url: '/alpha' },
				{ pipeline_id: 'pipe-2', adm_status: 1, cluster_url: '/beta' }
			]
		})

		vi.mocked(clusterService.forwardToCluster).mockImplementation(
			async (_cluster, path, opts) => {
				if (path === '/api/v1/pipelines/pipe-1' && opts?.method === 'GET') {
					return {
						status: 200,
						data: {
							success: true,
							data: {
								name: 'Pipeline Alpha',
								adm_status: 1,
								host_ids: ['h-1'],
								sink_ids: ['s-1'],
								last_updated: '2026-10-22T00:00:00Z'
							}
						}
					} as any
				}
				if (path === '/api/v1/pipelines/pipe-2' && opts?.method === 'GET') {
					return {
						status: 200,
						data: {
							success: true,
							data: {
								name: 'Pipeline Beta',
								adm_status: 0,
								host_ids: ['h-2'],
								sink_ids: ['s-2'],
								last_updated: '2026-10-22T01:00:00Z'
							}
						}
					} as any
				}
				return {
					status: 200,
					data: { success: true }
				} as any
			}
		)

		const res = await pipelinesBulkUpdateHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([
			{ pipeline_id: 'pipe-1', cluster_url: '/alpha' },
			{ pipeline_id: 'pipe-2', cluster_url: '/beta' }
		])
		expect(res.data?.failed).toEqual([])

		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterAlpha,
			'/api/v1/pipelines/pipe-1',
			expect.objectContaining({
				method: 'PUT',
				body: {
					name: 'Pipeline Alpha',
					adm_status: 0,
					host_ids: ['h-1'],
					sink_ids: ['s-1'],
					last_updated: '2026-10-22T00:00:00Z',
					force: true
				}
			})
		)
		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterBeta,
			'/api/v1/pipelines/pipe-2',
			expect.objectContaining({
				method: 'PUT',
				body: {
					name: 'Pipeline Beta',
					adm_status: 1,
					host_ids: ['h-2'],
					sink_ids: ['s-2'],
					last_updated: '2026-10-22T01:00:00Z',
					force: true
				}
			})
		)
	})

	it('propagates 401 when all upstream attempts return 401', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ pipeline_id: 'pipe-1', adm_status: 1, cluster_url: '/alpha' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 401,
			data: { error: { detail: 'Token expired' } }
		} as any)

		const res = await pipelinesBulkUpdateHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
		expect(res.success).toBe(false)
	})

	it('handles bulk-delete with empty check and partial failure reporting', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await pipelinesBulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ pipeline_id: 'pipe-1', cluster_url: '/alpha' },
				{ pipeline_id: 'pipe-2', cluster_url: '/alpha' },
				{ pipeline_id: 'already-gone', cluster_url: '/alpha' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockImplementation(async (_cluster, path) => {
			if (path === '/api/v1/pipelines/pipe-1') {
				return { status: 200, data: { success: true } } as any
			}
			if (path === '/api/v1/pipelines/already-gone') {
				return { status: 404, data: { error: { detail: 'Pipeline not found' } } } as any
			}
			return {
				status: 403,
				data: { error: { detail: 'Forbidden' } }
			} as any
		})

		const res = await pipelinesBulkDeleteHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([
			{ pipeline_id: 'pipe-1', cluster_url: '/alpha' },
			{ pipeline_id: 'already-gone', cluster_url: '/alpha' }
		])
		expect(res.data?.failed).toEqual([
			{ pipeline_id: 'pipe-2', cluster_url: '/alpha', error: 'Forbidden' }
		])
	})
})
