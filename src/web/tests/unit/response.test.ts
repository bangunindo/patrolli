// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { mergeDynamicResponses } from '@@/server/utils/response'
import type { ICluster } from '@@/shared/types/cluster.type'

const makeCluster = (id: number): ICluster => ({
	key: `node${id}`,
	name: `node${id}`,
	url: `http://node${id}.local:8080`,
	clientPath: `/node${id}`
})

describe('mergeDynamicResponses', () => {
	it('deduplicates unreachable_nodes while merging items and summing total', () => {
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
})
