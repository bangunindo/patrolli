<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import appHelper from '@/app/helpers/app.helper'
import { formatUtcDateTimeWithRelative } from '@/app/helpers/date.helper'
import AppLoading from '@/components/app/loading/AppLoading.vue'
import ConfigDrawer from '@/components/app/navigation/ConfigDrawer.vue'
import ExecuteNowButton from '@/components/configuration/items/ExecuteNowButton.vue'
import ModalExecuteNow from '@/components/configuration/items/ModalExecuteNow.vue'
import Stats from '@/components/configuration/items/stats/Stats.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import { useItemStatsSocket } from '@/composables/useItemStatsSocket'
import { useConfigurationStore } from '@/stores/configuration.store'
import { useItemsStore } from '@/stores/items.store'
import type { ItemStatsConnectionState, ItemStatsTarget } from '@@/shared/types/item-stats-ws.type'
import type { IItem, IItems } from '@@/shared/types/item.type'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'

const CONNECTION_BADGE_META: Record<ItemStatsConnectionState, { label: string; dotClass: string }> =
	{
		live: { label: 'Live', dotClass: 'bg-emerald-500' },
		reconnecting: { label: 'Reconnecting', dotClass: 'bg-amber-500 animate-pulse' },
		connecting: { label: 'Connecting', dotClass: 'bg-slate-400 animate-pulse' },
		disconnected: { label: 'Disconnected', dotClass: 'bg-rose-500' },
		idle: { label: 'Idle', dotClass: 'bg-slate-400' }
	}

function resolveItemCluster(item?: IItem | IItems | null, fallback?: string): string | undefined {
	const clusterName = item && 'cluster_name' in item ? item.cluster_name : undefined
	return item?.cluster_url || clusterName || fallback
}

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const route = useRoute()
const itemsStore = useItemsStore()
const configurationStore = useConfigurationStore()

const { drawerShow } = storeToRefs(configurationStore)

const fallbackCluster = computed(() => appHelper.normalizeClusterParam(route.query.cluster))

const statsTargets = computed<ItemStatsTarget[]>(() => {
	const drawerItem =
		drawerShow.value && itemsStore.currentItem?.item_id ? [itemsStore.currentItem] : []
	return [...drawerItem, ...itemsStore.items].map((item) => ({
		item_id: item.item_id,
		cluster_url: item.cluster_url,
		cluster_name: 'cluster_name' in item ? item.cluster_name : undefined
	}))
})

const itemStatsSocket = useItemStatsSocket({
	targets: statsTargets,
	fallbackCluster
})

const currentItemCluster = computed(() =>
	resolveItemCluster(itemsStore.currentItem, fallbackCluster.value)
)

const currentItemStatsEntry = computed(() =>
	itemStatsSocket.getItemStatsEntry(itemsStore.currentItem?.item_id, currentItemCluster.value)
)

const currentItemStats = computed(
	() => currentItemStatsEntry.value?.stats ?? itemsStore.currentItem?.stats ?? null
)

const currentItemConnectionState = computed<ItemStatsConnectionState>(() =>
	itemStatsSocket.getClusterConnectionState(currentItemCluster.value)
)

const isCurrentClusterRefreshing = computed(() =>
	itemStatsSocket.isClusterRefreshing(currentItemCluster.value)
)

const connectionBadgeMeta = computed(() => CONNECTION_BADGE_META[currentItemConnectionState.value])

const executeRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
let isUnmounted = false

function clearExecuteRefreshTimer(timerKey: string) {
	const existing = executeRefreshTimers.get(timerKey)
	if (existing) {
		clearTimeout(existing)
		executeRefreshTimers.delete(timerKey)
	}
}

function clearAllExecuteRefreshTimers() {
	for (const timer of executeRefreshTimers.values()) {
		clearTimeout(timer)
	}
	executeRefreshTimers.clear()
}

const getClusterUrls = (): string[] | undefined =>
	appHelper.getClusterUrls(route.query.cluster as string)

async function onItemExecuted() {
	const urls = getClusterUrls()
	const targetCluster = resolveItemCluster(itemsStore.executeTargetItem, currentItemCluster.value)
	await Promise.allSettled([itemsStore.fetchItems(urls)])
	if (isUnmounted) return

	itemStatsSocket.refreshCluster(targetCluster)
	const timerKey = appHelper.resolveClusterBffPrefix(targetCluster) || '__default__'
	clearExecuteRefreshTimer(timerKey)
	// Execute Now schedules the item for the next tick; poll again shortly after
	const timer = setTimeout(() => {
		executeRefreshTimers.delete(timerKey)
		itemStatsSocket.refreshCluster(targetCluster)
	}, 1500)
	executeRefreshTimers.set(timerKey, timer)
}

onUnmounted(() => {
	isUnmounted = true
	clearAllExecuteRefreshTimers()
	itemsStore.resetFilter()
	itemsStore.items = []
	itemsStore.currentItem = null
	itemsStore.closeExecuteModal(true)
	configurationStore.drawerShow = false
})
</script>

<template>
	<div class="w-full flex flex-col xl:flex-row gap-4 items-start viewport-lock-fill">
		<AppLayoutPageContainer class="w-full xl:flex-1 min-w-0">
			<AppLayoutPageHeader title="Items">
				<template #actions>
					<UiButton @click="itemsStore.toggleItemsModalForm(true)">
						<UiIcon name="plus" size="16px" />
						<span>Create Item for Host</span>
					</UiButton>
				</template>
			</AppLayoutPageHeader>

			<items-table
				:get-item-stats-entry="itemStatsSocket.getItemStatsEntry"
				:get-cluster-connection-state="itemStatsSocket.getClusterConnectionState"
				@toggle-drawer="drawerShow = true"
			/>
		</AppLayoutPageContainer>

		<ConfigDrawer
			v-model="drawerShow"
			:close-on-escape="!itemsStore.executeModalShow"
			@close="itemsStore.currentItem = null"
		>
			<template v-if="itemsStore.loading.form">
				<AppLoading container-height="32px" />
			</template>
			<Stats
				v-else
				:stats="currentItemStats"
				:stats-status="currentItemStatsEntry?.status"
				:connection-state="currentItemConnectionState"
			/>

			<template #footer>
				<div class="flex flex-col gap-2 w-full min-w-0">
					<div class="text-xs text-muted-foreground truncate">
						Last Update:
						{{
							formatUtcDateTimeWithRelative(currentItemStats?.snapshot?.last_attempt)
						}}
					</div>
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-1.5 text-xs">
							<span
								class="w-2 h-2 rounded-full shrink-0"
								:class="connectionBadgeMeta.dotClass"
							/>
							<span class="font-medium text-foreground">
								{{ connectionBadgeMeta.label }}
							</span>
						</div>
						<div class="flex items-center gap-2 shrink-0">
							<UiButton
								variant="outline"
								size="sm"
								:disabled="
									currentItemConnectionState !== 'live' ||
									itemsStore.loading.form ||
									isCurrentClusterRefreshing
								"
								title="Refresh live stats"
								aria-label="Refresh live stats"
								@click="itemStatsSocket.refreshCluster(currentItemCluster)"
							>
								<UiIcon
									name="refresh"
									size="14px"
									:class="{ 'animate-spin': isCurrentClusterRefreshing }"
								/>
							</UiButton>
							<ExecuteNowButton
								:item="itemsStore.currentItem"
								:loading="itemsStore.loading.form"
								@execute="itemsStore.openExecuteModal($event)"
							/>
							<UiButton variant="outline" size="sm" @click="drawerShow = false">
								Close
							</UiButton>
						</div>
					</div>
				</div>
			</template>
		</ConfigDrawer>

		<ModalExecuteNow
			v-if="itemsStore.executeTargetItem"
			:show-modal="itemsStore.executeModalShow"
			:item="itemsStore.executeTargetItem"
			:nodes="itemsStore.selection.nodes"
			:cluster-urls="getClusterUrls()"
			@dismiss="itemsStore.closeExecuteModal()"
			@executed="onItemExecuted"
		/>
	</div>
</template>
