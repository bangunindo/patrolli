// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
	capMergedPaginationItems,
	distributePagination,
	rebalancePaginationResponses
} from '@@/server/utils/pagination'
import { mergeDynamicResponses } from '@@/server/utils/response'
import { handleProxyGet } from '@@/server/modules/proxy/proxy.controller'
import * as clusterUtils from '@@/server/services/cluster.service'

import type { ICluster } from '@@/shared/types/cluster.type'

function makeCluster(index: number): ICluster {
	return {
		key: `node${index}`,
		name: `node${index}`,
		url: `http://localhost:808${index}`,
		clientPath: `/node${index}`
	}
}

function createMockProxyEvent(url: string, path: string) {
	return {
		method: 'GET',
		path: url,
		context: { params: { path } },
		node: {
			req: { url, headers: {} },
			res: { statusCode: 200 }
		}
	}
}

describe('Pagination Utilities & Rebalancing', () => {
	beforeEach(() => {
		vi.restoreAllMocks()
	})

	describe('distributePagination', () => {
		it('should return exact global offset and limit when nodeCount <= 1', () => {
			const result = distributePagination(10, 20, 1, 0)
			expect(result).toEqual({ offset: 10, limit: 20 })
		})

		it('should distribute limit and offset evenly between 2 nodes', () => {
			// Limit 10, Offset 0 -> node 0 gets 5, node 1 gets 5
			expect(distributePagination(0, 10, 2, 0)).toEqual({ offset: 0, limit: 5 })
			expect(distributePagination(0, 10, 2, 1)).toEqual({ offset: 0, limit: 5 })

			// Limit 10, Offset 10 (page 2) -> node 0 gets 5 (offset 5), node 1 gets 5 (offset 5)
			expect(distributePagination(10, 10, 2, 0)).toEqual({ offset: 5, limit: 5 })
			expect(distributePagination(10, 10, 2, 1)).toEqual({ offset: 5, limit: 5 })
		})

		it('should handle odd limits across nodes', () => {
			// Limit 5 across 2 nodes -> node 0 gets 3, node 1 gets 2
			expect(distributePagination(0, 5, 2, 0)).toEqual({ offset: 0, limit: 3 })
			expect(distributePagination(0, 5, 2, 1)).toEqual({ offset: 0, limit: 2 })
		})

		it('should guard globalLimit <= 0 without producing NaN', () => {
			expect(distributePagination(0, 0, 2, 0)).toEqual({ offset: 0, limit: 0 })
			expect(distributePagination(10, 0, 2, 1)).toEqual({ offset: 10, limit: 0 })
			expect(distributePagination(-5, -1, 3, 0)).toEqual({ offset: 0, limit: 0 })
		})

		it('should keep logical offset at 0 for overflow nodes across pages when nodeCount > globalLimit', () => {
			// 3 nodes, globalLimit = 2 -> node 2 gets logical limit 0 and offset 0 on page 1 and page 2
			expect(distributePagination(0, 2, 3, 2)).toEqual({ offset: 0, limit: 0 })
			expect(distributePagination(2, 2, 3, 2)).toEqual({ offset: 0, limit: 0 })
		})
	})

	describe('capMergedPaginationItems', () => {
		it('should slice merged item arrays to globalLimit while preserving unreachable_nodes and total', () => {
			const mergedResult = {
				status_code: 200,
				success: true,
				data: {
					items: [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }],
					unreachable_nodes: ['u-1', 'u-2', 'u-3'],
					total: 9
				}
			}

			capMergedPaginationItems(mergedResult, 2)

			expect(mergedResult.data.items).toEqual([{ item_id: '1' }, { item_id: '2' }])
			expect(mergedResult.data.unreachable_nodes).toEqual(['u-1', 'u-2', 'u-3'])
			expect(mergedResult.data.total).toBe(9)
		})
	})

	describe('rebalancePaginationResponses', () => {
		it('should fetch missing items from second cluster when first cluster has fewer items', async () => {
			const cluster1 = makeCluster(1)
			const cluster2 = makeCluster(2)

			// Merged result initially has 1 item from node1 and 5 items from node2 (total 6 items, but requested 10 items)
			// Total global items available: 50 (node1 has 1, node2 has 49)
			const mergedResult = {
				status_code: 200,
				success: true,
				data: {
					items: [
						{ id: '1-1', cluster_name: 'node1', cluster_url: '/node1' },
						{ id: '2-1', cluster_name: 'node2', cluster_url: '/node2' },
						{ id: '2-2', cluster_name: 'node2', cluster_url: '/node2' },
						{ id: '2-3', cluster_name: 'node2', cluster_url: '/node2' },
						{ id: '2-4', cluster_name: 'node2', cluster_url: '/node2' },
						{ id: '2-5', cluster_name: 'node2', cluster_url: '/node2' }
					],
					total: 50
				}
			}

			const initialResponses = [
				{
					cluster: cluster1,
					plan: { localOffset: 0, localLimit: 5 },
					data: { data: { items: [{ id: '1-1' }], total: 1 } },
					status: 200
				},
				{
					cluster: cluster2,
					plan: { localOffset: 0, localLimit: 5 },
					data: {
						data: {
							items: [
								{ id: '2-1' },
								{ id: '2-2' },
								{ id: '2-3' },
								{ id: '2-4' },
								{ id: '2-5' }
							],
							total: 49
						}
					},
					status: 200
				}
			]

			// Mock forwardToCluster for extra fetch from cluster2 (offset: 5, limit: 4)
			const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
				status: 200,
				headers: new Headers(),
				data: {
					data: {
						items: [{ id: '2-6' }, { id: '2-7' }, { id: '2-8' }, { id: '2-9' }],
						total: 49
					}
				}
			})

			await rebalancePaginationResponses({
				mergedResult,
				initialResponses,
				fullApiPath: '/api/items',
				method: 'GET',
				reqHeaders: {},
				query: {},
				offset: 0,
				limit: 10
			})

			// Forward should be called for cluster2 with offset: 5 and limit: 4
			expect(forwardSpy).toHaveBeenCalledWith(
				cluster2,
				'/api/items',
				expect.objectContaining({
					query: expect.objectContaining({ offset: 5, limit: 4 })
				})
			)

			// Total items in mergedResult should now be 10 (6 initial + 4 extra)
			expect(mergedResult.data.items.length).toBe(10)
			expect(mergedResult.data.items[6]).toMatchObject({
				id: '2-6',
				cluster_name: 'node2',
				cluster_url: '/node2'
			})
		})

		it('should do nothing if fetched items already satisfy limit', async () => {
			const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster')

			const mergedResult = {
				data: {
					items: new Array(10).fill({ id: 'x' }),
					total: 20
				}
			}

			await rebalancePaginationResponses({
				mergedResult,
				initialResponses: [],
				fullApiPath: '/api/items',
				method: 'GET',
				reqHeaders: {},
				query: {},
				offset: 0,
				limit: 10
			})

			expect(forwardSpy).not.toHaveBeenCalled()
		})

		it('should ignore unreachable_nodes metadata array when rebalancing items/by-state responses', async () => {
			const cluster1 = makeCluster(1)
			const cluster2 = makeCluster(2)

			const mergedResult = {
				status_code: 200,
				success: true,
				data: {
					unreachable_nodes: ['u-1', 'u-2', 'u-3', 'u-4', 'u-5'],
					items: [{ item_id: '2-1', cluster_name: 'node2', cluster_url: '/node2' }],
					total: 4
				}
			}

			const initialResponses = [
				{
					cluster: cluster1,
					plan: { localOffset: 0, localLimit: 2 },
					data: {
						data: {
							unreachable_nodes: ['u-1', 'u-2', 'u-3', 'u-4', 'u-5'],
							items: [],
							total: 0
						}
					},
					status: 200
				},
				{
					cluster: cluster2,
					plan: { localOffset: 0, localLimit: 2 },
					data: {
						data: {
							unreachable_nodes: [],
							items: [{ item_id: '2-1' }],
							total: 4
						}
					},
					status: 200
				}
			]

			const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
				status: 200,
				headers: new Headers(),
				data: {
					data: {
						unreachable_nodes: ['u-5', 'u-6'],
						items: [{ item_id: '2-2' }, { item_id: '2-3' }, { item_id: '2-4' }],
						total: 4
					}
				}
			})

			await rebalancePaginationResponses({
				mergedResult,
				initialResponses,
				fullApiPath: '/api/v1/items/by-state',
				method: 'GET',
				reqHeaders: {},
				query: { states: ['failing'] },
				offset: 0,
				limit: 4
			})

			expect(forwardSpy).toHaveBeenCalledWith(
				cluster2,
				'/api/v1/items/by-state',
				expect.objectContaining({
					query: expect.objectContaining({ offset: 1, limit: 3 })
				})
			)
			expect(mergedResult.data.items.map((i: any) => i.item_id)).toEqual([
				'2-1',
				'2-2',
				'2-3',
				'2-4'
			])
			expect(mergedResult.data.unreachable_nodes).toEqual([
				'u-1',
				'u-2',
				'u-3',
				'u-4',
				'u-5',
				'u-6'
			])
		})

		it('should deduplicate unreachable_nodes in mergeDynamicResponses while merging items and summing total', () => {
			const cluster1 = makeCluster(1)
			const cluster2 = makeCluster(2)

			const merged = mergeDynamicResponses([
				{
					cluster: cluster1,
					status: 200,
					data: {
						success: true,
						data: {
							items: [{ item_id: '1' }],
							total: 1,
							unreachable_nodes: ['u-1', 'u-2']
						}
					}
				},
				{
					cluster: cluster2,
					status: 200,
					data: {
						success: true,
						data: {
							items: [{ item_id: '2' }],
							total: 2,
							unreachable_nodes: ['u-2', 'u-3']
						}
					}
				}
			])

			expect(merged.data.total).toBe(3)
			expect(merged.data.items).toEqual([
				{ item_id: '1', cluster_url: '/node1', cluster_name: 'node1' },
				{ item_id: '2', cluster_url: '/node2', cluster_name: 'node2' }
			])
			expect(merged.data.unreachable_nodes).toEqual(['u-1', 'u-2', 'u-3'])
		})

		it('should initialize unreachable_nodes when absent in mergedResult during rebalance', async () => {
			const cluster1 = makeCluster(1)
			const cluster2 = makeCluster(2)

			const mergedResult: any = {
				status_code: 200,
				success: true,
				data: {
					items: [{ item_id: '2-1', cluster_name: 'node2', cluster_url: '/node2' }],
					total: 3
				}
			}

			const initialResponses = [
				{
					cluster: cluster1,
					plan: { localOffset: 0, localLimit: 1 },
					data: { data: { items: [], total: 0 } },
					status: 200
				},
				{
					cluster: cluster2,
					plan: { localOffset: 0, localLimit: 1 },
					data: { data: { items: [{ item_id: '2-1' }], total: 3 } },
					status: 200
				}
			]

			vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
				status: 200,
				headers: new Headers(),
				data: {
					data: {
						unreachable_nodes: ['u-1', 'u-2'],
						items: [{ item_id: '2-2' }],
						total: 3
					}
				}
			})

			await rebalancePaginationResponses({
				mergedResult,
				initialResponses,
				fullApiPath: '/api/v1/items/by-state',
				method: 'GET',
				reqHeaders: {},
				query: { states: ['failing'] },
				offset: 0,
				limit: 2
			})

			expect(mergedResult.data.items.map((i: any) => i.item_id)).toEqual(['2-1', '2-2'])
			expect(mergedResult.data.unreachable_nodes).toEqual(['u-1', 'u-2'])
		})
	})

	describe('handleProxyGet multi-cluster pagination with clusterCount > limit', () => {
		const clusters: ICluster[] = [makeCluster(1), makeCluster(2), makeCluster(3)]

		it('should query all clusters with min limit=1, cap items to global limit, and preserve total and unreachable_nodes', async () => {
			vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(clusters)
			const payloadsByNode: Record<
				string,
				{ items: any[]; total: number; unreachable_nodes: string[] }
			> = {
				node1: { items: [{ item_id: '1-1' }], total: 5, unreachable_nodes: ['u-1'] },
				node2: { items: [{ item_id: '2-1' }], total: 5, unreachable_nodes: ['u-1', 'u-2'] },
				node3: { items: [{ item_id: '3-1' }], total: 5, unreachable_nodes: ['u-3'] }
			}
			const forwardSpy = vi
				.spyOn(clusterUtils, 'forwardToCluster')
				.mockImplementation(async (cluster) => ({
					status: 200,
					headers: new Headers(),
					data: { success: true, data: payloadsByNode[cluster.key] }
				}))

			const event = createMockProxyEvent(
				'/api/v1/items/by-state?states=failing&limit=2&offset=0',
				'v1/items/by-state'
			)
			const result = await handleProxyGet(event as any)

			expect(forwardSpy).toHaveBeenCalledTimes(3)
			for (const call of forwardSpy.mock.calls) {
				expect(call[2]?.query?.limit).toBe(1)
				expect(call[2]?.query?.offset).toBe(0)
			}
			expect(result.data.items.map((i: any) => i.item_id)).toEqual(['1-1', '2-1'])
			expect(result.data.total).toBe(15)
			expect(result.data.unreachable_nodes).toEqual(['u-1', 'u-2', 'u-3'])
		})

		it('should use overflow cluster probe item and rebalance without duplicating it when earlier clusters are empty', async () => {
			vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(clusters)
			const forwardSpy = vi
				.spyOn(clusterUtils, 'forwardToCluster')
				.mockImplementation(async (cluster, _path, opts) => {
					if (cluster.key === 'node1' || cluster.key === 'node2') {
						return {
							status: 200,
							headers: new Headers(),
							data: {
								success: true,
								data: { items: [], total: 0, unreachable_nodes: [] }
							}
						}
					}
					const offset = opts?.query?.offset
					return {
						status: 200,
						headers: new Headers(),
						data: {
							success: true,
							data: {
								items: [{ item_id: offset === 0 ? '3-1' : '3-2' }],
								total: 5,
								unreachable_nodes: offset === 0 ? ['u-3'] : ['u-3', 'u-4']
							}
						}
					}
				})

			const event = createMockProxyEvent(
				'/api/v1/items/by-state?states=failing&limit=2&offset=0',
				'v1/items/by-state'
			)
			const result = await handleProxyGet(event as any)

			expect(forwardSpy).toHaveBeenCalledTimes(4)
			expect(forwardSpy.mock.calls[3]?.[0].key).toBe('node3')
			expect(forwardSpy.mock.calls[3]?.[2]?.query).toMatchObject({ offset: 1, limit: 1 })
			expect(result.data.items.map((i: any) => i.item_id)).toEqual(['3-1', '3-2'])
			expect(result.data.total).toBe(5)
			expect(result.data.unreachable_nodes).toEqual(['u-3', 'u-4'])
		})

		it('should bypass paginated distribution when limit <= 0 without producing NaN offset', async () => {
			vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(clusters)
			const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
				status: 200,
				headers: new Headers(),
				data: {
					success: true,
					data: { items: [], total: 42 }
				}
			})

			const event = createMockProxyEvent('/api/v1/items?limit=0&offset=0', 'v1/items')
			const result = await handleProxyGet(event as any)

			expect(forwardSpy).toHaveBeenCalledTimes(3)
			for (const call of forwardSpy.mock.calls) {
				expect(call[2]?.query?.limit).toBe('0')
				expect(call[2]?.query?.offset).toBe('0')
				expect(Number.isNaN(Number(call[2]?.query?.offset))).toBe(false)
			}
			expect(result.data.total).toBe(126)
		})
	})
})
