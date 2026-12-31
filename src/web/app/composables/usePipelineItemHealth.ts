// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, shallowRef } from 'vue'
import { refDebounced } from '@vueuse/core'
import { isItemActive } from '@/app/helpers/item.helper'
import { useItemStatsSocket } from '@/composables/useItemStatsSocket'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import type { StatsSnapshot } from '@@/shared/generated/patrolliAPI.schemas.type'

const SCROLL_SETTLE_MS = 150

export interface PipelineItemHealth {
	snapshot: StatsSnapshot | null
	status: 'available' | 'pending' | 'reconnecting' | 'disconnected' | 'none'
}

/** Live collection health of the rows on screen. A subscription cannot hold every item. */
export function usePipelineItemHealth() {
	const store = usePipelineBuildStore()

	const visibleItems = shallowRef<any[]>([])
	const settledItems = refDebounced(visibleItems, SCROLL_SETTLE_MS)

	function getCluster(item: any): string | undefined {
		return store.clusterUrl || item?.cluster_url || item?.cluster_name || undefined
	}

	const socket = useItemStatsSocket({
		// Nodes report nothing for inactive items.
		targets: computed(() =>
			settledItems.value
				.filter(isItemActive)
				.map((item) => ({ item_id: item.item_id, cluster_url: getCluster(item) }))
		)
	})

	function getItemHealth(item: any): PipelineItemHealth {
		if (!isItemActive(item)) return { snapshot: null, status: 'none' }
		const cluster = getCluster(item)
		const entry = socket.getItemStatsEntry(item.item_id, cluster)
		const snapshot = entry?.stats?.snapshot ?? null
		if (snapshot) return { snapshot, status: 'available' }

		const connection = socket.getClusterConnectionState(cluster)
		if (connection === 'reconnecting' || connection === 'disconnected') {
			return { snapshot, status: connection }
		}
		const isPending = entry ? entry.status === 'pending' : connection !== 'idle'
		return { snapshot, status: isPending ? 'pending' : 'none' }
	}

	function setVisibleItems(items: any[]) {
		visibleItems.value = items
	}

	return { setVisibleItems, getItemHealth }
}
