// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import endpointsBulkDeleteHandler from '@@/server/api/endpoints/bulk-delete.post'
import endpointsBulkStatusHandler from '@@/server/api/endpoints/bulk-status.post'
import listenersBulkDeleteHandler from '@@/server/api/listeners/bulk-delete.post'
import listenersBulkStatusHandler from '@@/server/api/listeners/bulk-status.post'
import sinksBulkDeleteHandler from '@@/server/api/sinks/bulk-delete.post'
import sinksBulkStatusHandler from '@@/server/api/sinks/bulk-status.post'
import templatesBulkDeleteHandler from '@@/server/api/templates/bulk-delete.post'
import * as clusterService from '@@/server/services/cluster.service'
import { BULK_BATCH_SIZE } from '@@/shared/constants/bulk.constant'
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

describe('BFF Bulk Endpoints for Endpoints, Listeners, Sinks, and Templates', () => {
	const clusterAlpha = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }
	const clusterBeta = { name: 'Beta', clientPath: '/beta', url: 'http://beta' }

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
	})

	it('handles endpoint bulk-status and bulk-delete with validation and upstream calls', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await endpointsBulkStatusHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{
					endpoint_id: 'ep-1',
					host_id: 'h-1',
					name: 'EP 1',
					config: { type: 'http' },
					adm_status: 0,
					cluster_url: '/alpha'
				},
				{
					endpoint_id: 'ep-bad',
					host_id: '',
					name: 'EP Bad',
					config: { type: 'http' },
					adm_status: 0,
					cluster_url: '/alpha'
				}
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 200,
			data: { success: true, data: {} }
		} as any)

		const statusRes = await endpointsBulkStatusHandler(event)
		expect(statusRes.data?.succeeded).toEqual([{ endpoint_id: 'ep-1', cluster_url: '/alpha' }])
		expect(statusRes.data?.failed).toEqual([
			{ endpoint_id: 'ep-bad', cluster_url: '/alpha', error: 'Missing host_id' }
		])
		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterAlpha,
			'/api/v1/endpoints/ep-1',
			expect.objectContaining({
				method: 'PUT',
				body: { host_id: 'h-1', name: 'EP 1', config: { type: 'http' }, adm_status: 0 }
			})
		)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ endpoint_id: 'ep-1', cluster_url: '/alpha' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 200,
			data: { success: true }
		} as any)
		const delRes = await endpointsBulkDeleteHandler(event)
		expect(delRes.data?.succeeded).toEqual([{ endpoint_id: 'ep-1', cluster_url: '/alpha' }])
	})

	it('handles listener bulk-status and bulk-delete preserving optional fields', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{
					listener_id: 'ln-1',
					name: 'Syslog',
					config: { type: 'syslog' },
					labels: { zone: 'dmz' },
					adm_status: 1,
					batch: { batch_size: 10 },
					worker_count: 2,
					disable_cluster_forwarding: true,
					cluster_url: '/beta'
				}
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 200,
			data: { success: true, data: {} }
		} as any)

		const statusRes = await listenersBulkStatusHandler(event)
		expect(statusRes.data?.succeeded).toEqual([{ listener_id: 'ln-1', cluster_url: '/beta' }])
		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterBeta,
			'/api/v1/listeners/ln-1',
			expect.objectContaining({
				method: 'PUT',
				body: {
					name: 'Syslog',
					config: { type: 'syslog' },
					adm_status: 1,
					labels: { zone: 'dmz' },
					batch: { batch_size: 10 },
					worker_count: 2,
					disable_cluster_forwarding: true
				}
			})
		)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ listener_id: 'ln-1', cluster_url: '/beta' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 200,
			data: { success: true }
		} as any)
		const delRes = await listenersBulkDeleteHandler(event)
		expect(delRes.data?.succeeded).toEqual([{ listener_id: 'ln-1', cluster_url: '/beta' }])
	})

	it('handles sink bulk-status via GET then PUT preserving inputs and propagating 401', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ sink_id: 'sk-1', adm_status: 0, cluster_url: '/alpha' },
				{ sink_id: 'sk-missing', adm_status: 0, cluster_url: '/alpha' }
			]
		})

		vi.mocked(clusterService.forwardToCluster).mockImplementation(async (_c, path, opts) => {
			if (opts?.method === 'GET' && path === '/api/v1/sinks/sk-1') {
				return {
					status: 200,
					data: {
						success: true,
						data: {
							sink_id: 'sk-1',
							name: 'ClickHouse',
							batch: { batch_size: 100 },
							channel: { type: 'memory' },
							config: { type: 'clickhouse' },
							labels: { env: 'prod' },
							inputs: ['proc-1', 'proc-2'],
							retry: { max_retries: 3 },
							worker_count: 4
						}
					}
				} as any
			}
			if (opts?.method === 'GET' && path === '/api/v1/sinks/sk-missing') {
				return {
					status: 404,
					data: { success: false, error: { detail: 'Sink not found' } }
				} as any
			}
			return { status: 200, data: { success: true, data: {} } } as any
		})

		const res = await sinksBulkStatusHandler(event)
		expect(res.data?.succeeded).toEqual([{ sink_id: 'sk-1', cluster_url: '/alpha' }])
		expect(res.data?.failed).toEqual([
			{ sink_id: 'sk-missing', cluster_url: '/alpha', error: 'Sink not found' }
		])

		const putCall = vi
			.mocked(clusterService.forwardToCluster)
			.mock.calls.find(
				([, path, opts]) => path === '/api/v1/sinks/sk-1' && opts?.method === 'PUT'
			)
		expect(putCall?.[2]?.body).toEqual({
			name: 'ClickHouse',
			adm_status: 0,
			batch: { batch_size: 100 },
			channel: { type: 'memory' },
			config: { type: 'clickhouse' },
			labels: { env: 'prod' },
			inputs: ['proc-1', 'proc-2'],
			retry: { max_retries: 3 },
			worker_count: 4
		})

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ sink_id: 'sk-1', cluster_url: '/alpha' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 401,
			data: { success: false, error: { detail: 'Unauthorized' } }
		} as any)
		const unauthRes = await sinksBulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
		expect(unauthRes.success).toBe(false)
	})

	it('handles template bulk-delete with size limit, deduplication, and multi-cluster deletion', async () => {
		const event = {} as any
		const tooMany = Array.from({ length: BULK_BATCH_SIZE + 1 }, (_, i) => ({
			template_id: `tpl-${i}`,
			cluster_url: '/alpha'
		}))
		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: tooMany })
		const overRes = await templatesBulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(overRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ template_id: 'tpl-1', cluster_url: '/alpha' },
				{ template_id: 'tpl-1', cluster_url: '/alpha' },
				{ template_id: 'tpl-2', cluster_url: '/beta' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 200,
			data: { success: true }
		} as any)

		const res = await templatesBulkDeleteHandler(event)
		expect(res.data?.succeeded).toEqual([
			{ template_id: 'tpl-1', cluster_url: '/alpha' },
			{ template_id: 'tpl-2', cluster_url: '/beta' }
		])
		expect(res.data?.failed).toEqual([
			{
				template_id: 'tpl-1',
				cluster_url: '/alpha',
				error: 'Duplicate template_id in request'
			}
		])
	})
})
