<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatUtcDate } from '@/app/helpers/date.helper'
import AppTable from '@/components/app/AppTable.vue'
import { useItemsStore } from '@/stores/items.store'
import type { IItemIpStatsParams } from '@@/shared/types/item.type'
import { Icon } from '@iconify/vue'
import { useDebounceFn } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

const headerTable = [
	{ key: 'ip', title: 'IP Address', sortable: true },
	{ key: 'first_seen', title: 'First Seen', sortable: true },
	{ key: 'last_seen', title: 'Last Seen', sortable: true },
	{ key: 'total_records', title: 'Total Records', sortable: true }
]

const props = defineProps<{
	showModal: boolean
}>()

const emit = defineEmits<{
	(e: 'update:showModal', value: boolean): void
}>()

const itemsStore = useItemsStore()

const isModalShow = computed({
	get: () => props.showModal,
	set: (value: boolean) => emit('update:showModal', value)
})

const stats = computed(() => itemsStore.itemIpStats?.data)
const entries = computed(() => stats.value?.entries ?? [])
const failedNodes = computed(() => stats.value?.failed_nodes ?? [])
const isLoading = computed(() => itemsStore.loading.ipStats)
const errorMessage = computed(() => itemsStore.ipStatsError)
const isDisabled = computed(() => stats.value?.enabled === false)
const isPartial = computed(
	() => !errorMessage.value && (Boolean(stats.value?.partial) || failedNodes.value.length > 0)
)

// Exact IP filter: going back to page 1 whenever the filter changes.
const ipQuery = ref('')
const debounceSearch = useDebounceFn((raw: string) => {
	itemsStore.filterIpStats.ip = raw.trim()
	itemsStore.filterIpStats.offset = 0
	itemsStore.ipStatsPagination.currentPage = 1
}, 500)
watch(ipQuery, (value) => debounceSearch(String(value ?? '')))

function onChangePage(payload: { offset: number; limit: number; page: number }) {
	itemsStore.ipStatsPagination.currentPage = payload.page
	itemsStore.ipStatsPagination.rows = payload.limit
	itemsStore.filterIpStats.limit = payload.limit
	itemsStore.filterIpStats.offset = payload.offset
}

// A cleared sort (null) falls back to the API default: last_seen, desc.
function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	itemsStore.filterIpStats.sort = (payload.key ?? undefined) as IItemIpStatsParams['sort']
	itemsStore.filterIpStats.order = payload.order ?? undefined
	itemsStore.filterIpStats.offset = 0
	itemsStore.ipStatsPagination.currentPage = 1
}

watch(
	() => [
		itemsStore.selectedItemId,
		itemsStore.filterIpStats.ip,
		itemsStore.filterIpStats.sort,
		itemsStore.filterIpStats.order,
		itemsStore.filterIpStats.limit,
		itemsStore.filterIpStats.offset
	],
	() => {
		if (!itemsStore.selectedItemId) return
		itemsStore.fetchItemIpStats()
	},
	{ immediate: true }
)
</script>

<template>
	<UiDialog v-model:open="isModalShow">
		<UiDialogContent class="sm:max-w-4xl max-h-[90dvh] overflow-y-auto">
			<UiDialogHeader>
				<div class="flex flex-row gap-3 items-center">
					<div
						class="flex flex-row justify-center items-center p-2 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
					>
						<Icon icon="lucide:network" class="size-5" />
					</div>
					<UiDialogTitle class="text-base font-semibold">IP Stats</UiDialogTitle>
				</div>
			</UiDialogHeader>

			<div class="flex flex-col gap-3 min-h-0">
				<!-- ============ Summary + filter ============ -->
				<div class="flex flex-wrap items-end justify-between gap-3">
					<div class="flex flex-col rounded-lg border px-4 py-2.5 min-w-[9rem]">
						<span class="text-xs text-muted-foreground">Distinct IPs</span>
						<span
							v-if="isLoading && !stats"
							class="mt-1 h-7 w-12 rounded bg-muted animate-pulse"
						/>
						<span v-else class="text-2xl font-semibold tabular-nums leading-tight">
							<span
								v-if="isPartial"
								class="text-base font-medium text-amber-600 dark:text-amber-400"
								title="Incomplete result"
								>≥
							</span>
							{{ stats ? stats.tracked_ips.toLocaleString() : '—' }}
						</span>
					</div>

					<div class="flex flex-col gap-1">
						<label for="ip-filter" class="text-xs text-muted-foreground">
							Filter by IP address (exact match)
						</label>
						<div class="relative w-[280px]">
							<UiIcon
								name="magnify"
								size="18px"
								class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
							/>
							<UiInput
								id="ip-filter"
								v-model="ipQuery"
								class="pl-9 h-9 border-[#D8D9DB] dark:border-border rounded-md shadow-xs text-sm"
								placeholder="e.g. 10.0.0.12"
								autocomplete="off"
							/>
						</div>
					</div>
				</div>

				<!-- ============ Warnings (above the table) ============ -->
				<!-- API error -->
				<div
					v-if="errorMessage"
					role="alert"
					class="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
				>
					<Icon icon="lucide:circle-alert" class="size-4 mt-0.5 shrink-0" />
					<p class="flex-1">
						Failed to load IP stats.
						<span class="text-xs opacity-80">{{ errorMessage }}</span>
					</p>
					<UiButton
						variant="outline"
						size="sm"
						class="h-7"
						:disabled="isLoading"
						@click="itemsStore.fetchItemIpStats()"
					>
						Retry
					</UiButton>
				</div>

				<!-- ip_stats disabled -->
				<div
					v-if="isDisabled"
					role="status"
					class="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground"
				>
					<Icon icon="lucide:info" class="size-4 mt-0.5 shrink-0" />
					<p>
						IP stats is not enabled for this item. Enable
						<code class="font-mono">ip_stats</code> on the listener to start collecting.
					</p>
				</div>

				<!-- Partial result: unreachable cluster nodes -->
				<div
					v-if="isPartial"
					role="status"
					class="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
				>
					<Icon icon="lucide:alert-triangle" class="size-4 mt-0.5 shrink-0" />
					<p>
						Results may be incomplete.
						<template v-if="failedNodes.length">
							{{ failedNodes.length }} cluster
							{{ failedNodes.length === 1 ? 'node' : 'nodes' }} could not be reached
							(<span class="font-mono text-xs">{{ failedNodes.join(', ') }}</span
							>), so their IP data may be missing.
						</template>
						<template v-else>Some cluster nodes did not respond.</template>
					</p>
				</div>

				<!-- ============ Table ============ -->
				<AppTable
					:columns="headerTable"
					:data="entries"
					:pagination="itemsStore.ipStatsPagination"
					:loading="isLoading"
					:has-error="Boolean(errorMessage)"
					:use-selection="false"
					:use-action="false"
					entity-label="IP addresses"
					:sort-key="itemsStore.filterIpStats.sort ?? null"
					:sort-order="itemsStore.filterIpStats.order ?? null"
					@update:page="onChangePage"
					@update:sort="onSort"
				>
					<template #col.ip="prop">
						<span class="font-mono">{{ prop.data.ip }}</span>
					</template>
					<template #col.first_seen="prop">
						{{ formatUtcDate(prop.data.first_seen) }}
					</template>
					<template #col.last_seen="prop">
						{{ formatUtcDate(prop.data.last_seen) }}
					</template>
					<template #col.total_records="prop">
						{{ prop.data.total_records.toLocaleString() }}
					</template>

					<template #no-data>
						<div class="text-center text-sm text-muted-foreground">
							{{
								errorMessage
									? 'No data to display.'
									: itemsStore.filterIpStats.ip
										? `No records for IP ${itemsStore.filterIpStats.ip}.`
										: 'No IP addresses observed yet.'
							}}
						</div>
					</template>
				</AppTable>
			</div>
		</UiDialogContent>
	</UiDialog>
</template>
