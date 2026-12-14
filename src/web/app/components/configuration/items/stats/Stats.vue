<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatSchedule } from '@/app/helpers/schedule.helper'
import { useItemsStore } from '@/stores/items.store'
import type {
	ItemsStatsResponse,
	ItemState,
	StatsSnapshot
} from '@@/shared/generated/patrolliAPI.schemas.type'
import type { ItemStatsConnectionState, ItemStatsStatus } from '@@/shared/types/item-stats-ws.type'
import { computed } from 'vue'

import StatsActivityStrip from '@/components/configuration/items/stats/StatsActivityStrip.vue'
import StatsAlertBanner from '@/components/configuration/items/stats/StatsAlertBanner.vue'
import StatsCounters from '@/components/configuration/items/stats/StatsCounters.vue'
import StatsHeader from '@/components/configuration/items/stats/StatsHeader.vue'
import StatsMetricsGrid from '@/components/configuration/items/stats/StatsMetricsGrid.vue'
import StatsRecentFailures from '@/components/configuration/items/stats/StatsRecentFailures.vue'

defineOptions({
	name: 'item-stats',
	alias: 'ItemStats'
})

const props = defineProps<{
	stats?: ItemsStatsResponse | null
	statsStatus?: ItemStatsStatus
	connectionState?: ItemStatsConnectionState
}>()

const itemsStore = useItemsStore()

const currentItem = computed(() => {
	return itemsStore.currentItem || null
})

const statsResponse = computed<ItemsStatsResponse | null>(() => {
	return props.stats ?? (currentItem.value as any)?.stats ?? null
})

const isWaitingInitialStats = computed(() => {
	return props.statsStatus === 'pending' && !statsResponse.value
})

const waitingStatsMeta = computed(() => {
	if (props.connectionState === 'reconnecting') {
		return {
			dotClass: 'bg-amber-500 animate-pulse',
			message: 'Reconnecting to live stats stream...',
			showSkeleton: false
		}
	}
	if (props.connectionState === 'disconnected') {
		return {
			dotClass: 'bg-rose-500',
			message: 'Live stats stream is offline. Waiting to reconnect...',
			showSkeleton: false
		}
	}
	return {
		dotClass: 'bg-slate-400 animate-pulse',
		message: 'Waiting for live stats snapshot...',
		showSkeleton: true
	}
})

const isStatsUnavailable = computed(() => {
	return props.statsStatus === 'unavailable' && !statsResponse.value
})

const snapshot = computed<StatsSnapshot | null>(() => {
	return statsResponse.value?.snapshot || null
})

const since = computed(() => {
	return statsResponse.value?.since || null
})

// Item Info
const itemName = computed(() => {
	return currentItem.value?.resolved_name || currentItem.value?.name || 'Item Statistics'
})

const itemId = computed(() => {
	if (!currentItem.value) return '-'
	return currentItem.value.item_id || currentItem.value.name || '-'
})

const itemType = computed(() => {
	return (currentItem.value?.type || 'unknown').toLowerCase()
})

const isListenerItem = computed(() => {
	return itemType.value.includes('listener')
})

const itemState = computed<ItemState>(() => {
	if (!snapshot.value) return 'unknown'
	return snapshot.value.state || 'unknown'
})

const collectionSchedule = computed(() => {
	if (isListenerItem.value) return 'Push / Event Driven'
	if (currentItem.value?.resolved_schedule) {
		return formatSchedule(currentItem.value.resolved_schedule)
	}
	if ((currentItem.value as any)?.schedule) {
		return formatSchedule((currentItem.value as any).schedule)
	}
	return 'Every 30s'
})
</script>

<template>
	<div
		class="flex flex-col gap-3 sm:gap-4 w-full text-slate-800 dark:text-slate-100 pb-4 min-w-0"
	>
		<!-- 1. Header Card -->
		<StatsHeader
			:item-name="itemName"
			:item-id="itemId"
			:item-type="itemType"
			:item-state="itemState"
		/>

		<div
			v-if="isWaitingInitialStats"
			class="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900"
		>
			<div class="flex items-center gap-2 text-xs text-muted-foreground">
				<span class="w-2 h-2 rounded-full shrink-0" :class="waitingStatsMeta.dotClass" />
				<span>{{ waitingStatsMeta.message }}</span>
			</div>
			<div v-if="waitingStatsMeta.showSkeleton" class="grid grid-cols-2 gap-3">
				<div class="h-16 rounded-xl bg-muted animate-pulse" />
				<div class="h-16 rounded-xl bg-muted animate-pulse" />
				<div class="h-16 rounded-xl bg-muted animate-pulse" />
				<div class="h-16 rounded-xl bg-muted animate-pulse" />
			</div>
		</div>

		<template v-else>
			<div
				v-if="isStatsUnavailable"
				class="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs text-muted-foreground flex items-center gap-2"
			>
				<UiIcon name="information-outline" size="16px" class="shrink-0" />
				<span>
					Live stats are currently unavailable for this item. Data will appear
					automatically once the owning node reports a snapshot.
				</span>
			</div>

			<!-- 2. Active Alert / Status Banner -->
			<StatsAlertBanner
				:item-state="itemState"
				:last-failure="snapshot?.last_failure"
				:consecutive-failures="snapshot?.consecutive_failures"
				:retries-spent="snapshot?.retries"
			/>

			<!-- 3. Metrics 2x2 Grid -->
			<StatsMetricsGrid
				:last-success="snapshot?.last_success"
				:last-nonempty="snapshot?.last_nonempty"
				:total-checks="snapshot?.total_checks"
				:total-failures="snapshot?.total_failures"
				:last-duration-ms="snapshot?.last_duration_ms"
				:last-lag-ms="snapshot?.last_lag_ms"
				:last-record-count="snapshot?.last_record_count"
				:is-listener="isListenerItem"
				:schedule="collectionSchedule"
				:next-check="snapshot?.next_check"
			/>

			<!-- 4. Collection Counters & Latest Run Summary -->
			<StatsCounters
				:total-checks="snapshot?.total_checks"
				:total-records="snapshot?.total_records"
				:total-failures="snapshot?.total_failures"
				:total-dropped="snapshot?.total_dropped"
				:last-record-count="snapshot?.last_record_count"
				:consecutive-failures="snapshot?.consecutive_failures"
				:since="since"
				:is-listener="isListenerItem"
			/>

			<!-- 5. 24-Hour Activity Strip (288 × 5-min Buckets) -->
			<StatsActivityStrip
				:activity-ok="snapshot?.activity_ok"
				:activity-fail="snapshot?.activity_fail"
				:activity-window-end="snapshot?.activity_window_end"
			/>

			<!-- 6. Recent Failures (Up to 10 entries) -->
			<StatsRecentFailures :failures="snapshot?.recent_failures" />
		</template>
	</div>
</template>
