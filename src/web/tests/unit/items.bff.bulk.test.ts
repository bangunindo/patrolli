// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import bulkDeleteHandler from '@@/server/api/items/bulk-delete.post'
import bulkStatusHandler from '@@/server/api/items/bulk-status.post'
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

describe('BFF POST /api/items/bulk-status & /api/items/bulk-delete', () => {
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
			item_id: `item-${i}`,
			adm_status: 1
		}))
		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: tooMany })
		const overRes = await bulkStatusHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(overRes.success).toBe(false)
	})

	it('validates item_id, adm_status, cluster target, and duplicates per cluster', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ item_id: '', adm_status: 1, cluster_url: '/alpha' },
				{ item_id: '..', adm_status: 1, cluster_url: '/alpha' },
				{ item_id: 'i-bad-status', adm_status: 2, cluster_url: '/alpha' },
				{ item_id: 'i-no-cluster', adm_status: 1 },
				{ item_id: 'i-ok', adm_status: 0, cluster_url: '/alpha' },
				{ item_id: 'i-ok', adm_status: 0, cluster_url: '/alpha' }
			]
		})

		vi.mocked(clusterService.forwardToCluster)
			.mockResolvedValueOnce({
				status: 200,
				data: {
					success: true,
					data: {
						item_id: 'i-ok',
						host_id: 'h-1',
						flags: 0,
						labels: {},
						name: 'CPU',
						schedule: '10s',
						timeout_ms: 5000,
						config: { type: 'dummy' }
					}
				}
			} as any)
			.mockResolvedValueOnce({
				status: 200,
				data: { success: true, data: {} }
			} as any)

		const res = await bulkStatusHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([{ item_id: 'i-ok', cluster_url: '/alpha' }])
		expect(res.data?.failed).toHaveLength(5)
		expect(res.data?.failed.map((f) => f.error)).toEqual([
			'Missing item_id',
			'Invalid item_id',
			'Invalid adm_status',
			'Cluster target is required in multi-cluster mode',
			'Duplicate item_id in request'
		])
	})

	it('routes bulk-status PUT to /host, /applied-template, and /template appropriately', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ item_id: 'host-item', adm_status: 0, cluster_url: '/alpha' },
				{ item_id: 'applied-item', adm_status: 1, cluster_url: '/alpha' },
				{ item_id: 'template-item', adm_status: 0, cluster_url: '/beta' }
			]
		})

		vi.mocked(clusterService.forwardToCluster).mockImplementation(
			async (_cluster, path, opts) => {
				if (opts?.method === 'GET') {
					if (path.endsWith('/host-item')) {
						return {
							status: 200,
							data: {
								success: true,
								data: {
									item_id: 'host-item',
									host_id: 'h-1',
									template_item_id: null,
									endpoint_id: 'ep-1',
									listener_id: null,
									flags: 1,
									labels: { env: 'prod' },
									name: 'Host Check',
									schedule: '30s',
									timeout_ms: 2000,
									config: { type: 'http' },
									retry: { max_retries: 2 }
								}
							}
						} as any
					}
					if (path.endsWith('/applied-item')) {
						return {
							status: 200,
							data: {
								success: true,
								data: {
									item_id: 'applied-item',
									host_id: 'h-1',
									template_item_id: 'ti-1',
									endpoint_id: null,
									listener_id: 'ln-1',
									flags: 0,
									labels: {},
									name: null,
									schedule: null,
									timeout_ms: null,
									config: null,
									retry: null
								}
							}
						} as any
					}
					return {
						status: 200,
						data: {
							success: true,
							data: {
								item_id: 'template-item',
								host_id: null,
								template_item_id: null,
								endpoint_id: 'should-omit',
								listener_id: 'should-omit',
								flags: 0,
								labels: { tier: 'base' },
								name: 'Template Check',
								schedule: '60s',
								timeout_ms: 3000,
								config: { type: 'ping' }
							}
						}
					} as any
				}

				return {
					status: 200,
					data: { success: true, data: {} }
				} as any
			}
		)

		const res = await bulkStatusHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([
			{ item_id: 'host-item', cluster_url: '/alpha' },
			{ item_id: 'applied-item', cluster_url: '/alpha' },
			{ item_id: 'template-item', cluster_url: '/beta' }
		])
		expect(res.data?.failed).toEqual([])

		const putCalls = vi
			.mocked(clusterService.forwardToCluster)
			.mock.calls.filter(([, , opts]) => opts?.method === 'PUT')

		const hostPut = putCalls.find(([, path]) => path === '/api/v1/items/host-item/host')
		expect(hostPut?.[2]?.body).toEqual({
			adm_status: 0,
			flags: 1,
			labels: { env: 'prod' },
			name: 'Host Check',
			schedule: '30s',
			timeout_ms: 2000,
			config: { type: 'http' },
			retry: { max_retries: 2 },
			endpoint_id: 'ep-1',
			listener_id: null
		})

		const appliedPut = putCalls.find(
			([, path]) => path === '/api/v1/items/applied-item/applied-template'
		)
		expect(appliedPut?.[2]?.body).toEqual({
			adm_status: 1,
			flags: 0,
			labels: {},
			name: null,
			schedule: null,
			timeout_ms: null,
			config: null,
			retry: null,
			endpoint_id: null,
			listener_id: 'ln-1'
		})

		const templatePut = putCalls.find(
			([, path]) => path === '/api/v1/items/template-item/template'
		)
		expect(templatePut?.[2]?.body).toEqual({
			adm_status: 0,
			flags: 0,
			labels: { tier: 'base' },
			name: 'Template Check',
			schedule: '60s',
			timeout_ms: 3000,
			config: { type: 'ping' }
		})
		expect(templatePut?.[2]?.body).not.toHaveProperty('endpoint_id')
		expect(templatePut?.[2]?.body).not.toHaveProperty('listener_id')
	})

	it('handles partial failures and returns 401 when all upstream attempts are unauthorized', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ item_id: 'i-1', cluster_url: '/alpha' },
				{ item_id: 'i-2', cluster_url: '/alpha' }
			]
		})

		vi.mocked(clusterService.forwardToCluster)
			.mockResolvedValueOnce({ status: 200, data: { success: true } } as any)
			.mockResolvedValueOnce({
				status: 404,
				data: { success: false, error: { detail: 'Item not found' } }
			} as any)

		const partialRes = await bulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 200)
		expect(partialRes.data?.succeeded).toEqual([{ item_id: 'i-1', cluster_url: '/alpha' }])
		expect(partialRes.data?.failed).toEqual([
			{ item_id: 'i-2', cluster_url: '/alpha', error: 'Item not found' }
		])

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ item_id: 'i-1', adm_status: 1, cluster_url: '/alpha' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
			status: 401,
			data: { success: false, error: { detail: 'Token expired' } }
		} as any)

		const unauthRes = await bulkStatusHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
		expect(unauthRes.success).toBe(false)
		expect(unauthRes.error?.detail).toBe('Token expired')
	})
})
