<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { useItemsStore } from '@/stores/items.store'

import AppTable from '@/components/app/AppTable.vue'
import ItemsFilterSidebar, {
	type ItemSidebarFilterValue
} from '@/components/configuration/items/FilterSidebar.vue'
import ModalItemsForm from '@/components/configuration/items/ModalForm.vue'
import ModalItemsTemplateForm from '@/components/configuration/items/ModalFormTemplate.vue'

import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import {
	areStringArraysEqual,
	countActiveSidebarFilters,
	normalizeStringArray
} from '@/app/helpers/filter.helper'
import { getItemExecuteDisabledReason } from '@/app/helpers/item.helper'
import { formatSchedule } from '@/app/helpers/schedule.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus, { type IBulkStatusOption } from '@/components/app/AppModalBulkStatus.vue'
import IpStatsModal from '@/components/configuration/items/IpStatsModal.vue'
import ModalDetail from '@/components/configuration/items/ModalDetail.vue'
import {
	Tooltip as UiTooltip,
	TooltipContent as UiTooltipContent,
	TooltipProvider as UiTooltipProvider,
	TooltipTrigger as UiTooltipTrigger
} from '@/components/ui/tooltip'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useFilterSidebar } from '@/composables/useFilterSidebar'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import itemsConstant, {
	ITEM_HEALTH_FILTER_STATES,
	STATE_META_MAP,
	type ItemHealthFilterState
} from '@@/shared/constants/items.constant'
import type { StatsSnapshot } from '@@/shared/generated/patrolliAPI.schemas.type'
import { FormMode } from '@@/shared/types/app.type'
import type { ItemStatsConnectionState, ItemStatsEntry } from '@@/shared/types/item-stats-ws.type'
import { ItemType, type IItem, type IItems } from '@@/shared/types/item.type'
import type { ITemplate } from '@@/shared/types/template.type'
import { watchDebounced } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'

const props = defineProps<{
	getItemStatsEntry?: (
		itemId?: string | null,
		cluster?: string | null
	) => ItemStatsEntry | undefined
	getClusterConnectionState?: (cluster?: string | null) => ItemStatsConnectionState
}>()

const emits = defineEmits(['toggleDrawer'])
const route = useRoute()
const router = useRouter()
const itemsStore = useItemsStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Item')

interface RowStatsView {
	snapshot: StatsSnapshot | null
	isPending: boolean
	connectionIssue: 'reconnecting' | 'disconnected' | null
}

function makeRowStatsKey(row: {
	item_id: string
	cluster_url?: string | null
	cluster_name?: string | null
}): string {
	return `${row.cluster_url || row.cluster_name || ''}:${row.item_id}`
}

const rowStatsByKey = computed<Record<string, RowStatsView>>(() => {
	const result: Record<string, RowStatsView> = {}
	for (const row of itemsStore.items) {
		const rowCluster = row.cluster_url || row.cluster_name
		const entry = props.getItemStatsEntry?.(row.item_id, rowCluster)
		const snapshot = entry?.stats?.snapshot ?? null
		const connState = props.getClusterConnectionState?.(rowCluster)
		const connectionIssue =
			!snapshot && (connState === 'reconnecting' || connState === 'disconnected')
				? connState
				: null
		result[makeRowStatsKey(row)] = {
			snapshot,
			connectionIssue,
			isPending: Boolean(!snapshot && !connectionIssue && entry?.status === 'pending')
		}
	}
	return result
})

function getRowStats(row?: {
	item_id: string
	cluster_url?: string | null
	cluster_name?: string | null
}): RowStatsView | undefined {
	if (!row?.item_id) return undefined
	return rowStatsByKey.value[makeRowStatsKey(row)]
}

const itemUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		states: { type: 'string[]', allowed: ITEM_HEALTH_FILTER_STATES },
		monitored_by: { type: 'string' },
		types: { type: 'string[]', allowed: Object.values(ItemType) },
		host_ids: { type: 'string[]' },
		endpoint_ids: { type: 'string[]' },
		listener_ids: { type: 'string[]' },
		template_ids: { type: 'string[]' },
		labels: { type: 'json-object' }
	},
	{
		allowedSortKeys: ['name']
	}
)

function syncUrl() {
	itemUrlSync.syncToRoute({
		filters: {
			name: itemsStore.filter.name,
			adm_status: itemsStore.filter.adm_status,
			states: itemsStore.filter.states,
			monitored_by: itemsStore.filter.monitored_by,
			types: itemsStore.filter.types,
			host_ids: itemsStore.filter.host_ids,
			endpoint_ids: itemsStore.filter.endpoint_ids,
			listener_ids: itemsStore.filter.listener_ids,
			template_ids: itemsStore.filter.template_ids,
			labels: itemsStore.filter.labels
		},
		page: itemsStore.pagination.currentPage,
		limit: itemsStore.pagination.rows,
		order_by: itemsStore.filter.order_by,
		order_dir: itemsStore.filter.order_dir
	})
}

const showModalDetail = ref<boolean>(false)

const getItemKey = (item: IItems) => makeClusterCompositeKey(item.item_id, item.cluster_url)

const itemBulkStatusOptions: IBulkStatusOption[] = [
	{
		value: 1,
		label: 'Active',
		description: 'Enable monitoring for selected items',
		dotClass: 'bg-emerald-500'
	},
	{
		value: 0,
		label: 'Inactive',
		description: 'Disable monitoring for selected items',
		dotClass: 'bg-rose-500'
	}
]

const {
	selectedItems,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedItemKey,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage: refetchItemsAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IItems>({
	items: () => itemsStore.items,
	totalRecords: () => itemsStore.pagination.totalRecords,
	getKey: getItemKey,
	fetchAllMatching: () => itemsStore.fetchAllMatchingItems(getClusterUrls()),
	singularLabel: 'item',
	pluralLabel: 'items',
	updateStatus: (targets, status, onProgress) =>
		itemsStore.bulkUpdateItemStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => itemsStore.bulkDeleteItems(targets, onProgress),
	paginationClamp: {
		fetchPage: () => itemsStore.fetchItems(getClusterUrls()),
		hasError: () => Boolean(itemsStore.tableError),
		pagination: itemsStore.pagination,
		setOffset: (offset) => {
			itemsStore.filter.offset = offset
		},
		syncUrl
	}
})

const isHealthFilterActive = computed(() => (itemsStore.filter.states?.length ?? 0) > 0)

const hasHealthIncompatibleFilter = computed(
	() =>
		itemsStore.filter.adm_status !== undefined ||
		(itemsStore.filter.template_ids?.length ?? 0) > 0 ||
		Boolean(itemsStore.filter.labels?.trim())
)

const getClusterUrls = (): string[] | undefined =>
	appHelper.getClusterUrls(route.query.cluster as string)

const headerTable = computed(() => [
	{
		key: 'name',
		title: 'Name',
		sortable: !isHealthFilterActive.value
	},
	{
		key: 'type',
		title: 'Type'
	},
	{
		key: 'host_name',
		title: 'Host Name'
	},
	{
		key: 'template',
		title: 'Template'
	},
	{
		key: 'resolved_adm_status',
		title: 'Status'
	},
	{
		key: 'health',
		title: 'Collection Health'
	},
	{
		key: 'output',
		title: 'Output'
	}
])

function onChangePage(payload: { offset: number; limit: number; page: number }) {
	itemsStore.pagination.currentPage = payload.page
	itemsStore.pagination.rows = payload.limit
	if (itemsStore.filter.offset !== payload.offset || itemsStore.filter.limit !== payload.limit) {
		itemsStore.filter.limit = payload.limit
		itemsStore.filter.offset = payload.offset
		syncUrl()
		itemsStore.fetchItems(getClusterUrls())
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	if (isHealthFilterActive.value) return
	itemsStore.filter.order_by = (payload.key as 'name' | undefined) ?? undefined
	itemsStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	itemsStore.fetchItems(getClusterUrls())
}

let detailCloseTimer: ReturnType<typeof setTimeout> | null = null

function cancelDetailCleanup() {
	if (!detailCloseTimer) return
	clearTimeout(detailCloseTimer)
	detailCloseTimer = null
}

async function toggleModalDetail(item: IItem | null = null) {
	if (item?.item_id && !showModalDetail.value) {
		cancelDetailCleanup()
		showModalDetail.value = true
		await itemsStore.fetchItemById(
			item.item_id,
			item.cluster_url ? [item.cluster_url] : getClusterUrls()
		)
	} else {
		showModalDetail.value = false
		detailCloseTimer = setTimeout(() => {
			if (!showModalDetail.value) {
				itemsStore.currentItem = null
			}
		}, 300)
	}
}

async function toggleDrawer(item: IItem) {
	cancelDetailCleanup()
	await itemsStore.fetchItemById(
		item.item_id,
		item.cluster_url ? [item.cluster_url] : getClusterUrls()
	)
	emits('toggleDrawer', item)
}

async function onEditFromDetail(item: IItem) {
	if (!(await confirmEdit(item.name || item.resolved_name))) return
	cancelDetailCleanup()
	showModalDetail.value = false
	itemsStore.toggleItemsModalForm(true, FormMode.UPDATE, item)
}

function toggleModalDelete(item: IItem | null = null) {
	if (!item) return

	void confirm({
		title: 'Delete',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this item?\nItem: ${item.name || item.resolved_name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const urls = item.cluster_url ? [item.cluster_url] : getClusterUrls()
			const targetKey = getItemKey(item)
			const res = await itemsStore.deleteItem(item.item_id ?? '', urls)
			if (res?.success === false) return
			removeSelectedItemKey(targetKey)
			await refetchItemsAndClampPage()
		}
	})
}

function navigateToItems(template: ITemplate) {
	if (template.template_id == null) return
	router.push({
		path: `/configuration/template/${template.template_id}/items`,
		query: template.cluster_name ? { cluster: template.cluster_name } : undefined
	})
}

function getIconFromState(state?: string) {
	if (!state) return 'information-outline'
	const icon = itemsConstant.icon.state[state]
	return icon ?? 'information-outline'
}

const formatCount = (val?: number | null) => (val ?? 0).toLocaleString()

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof ItemsFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<ItemSidebarFilterValue>(() => ({
	monitored_by: itemsStore.filter.monitored_by,
	adm_status: itemsStore.filter.adm_status,
	states: itemsStore.filter.states,
	types: itemsStore.filter.types,
	host_ids: itemsStore.filter.host_ids,
	endpoint_ids: itemsStore.filter.endpoint_ids,
	listener_ids: itemsStore.filter.listener_ids,
	template_ids: itemsStore.filter.template_ids,
	labels: itemsStore.filter.labels
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(itemsStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

let lastFetchedName = itemsStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (itemsStore.filter.name ?? '').trim()
	clearSelection()
	itemsStore.pagination.currentPage = 1
	itemsStore.filter.offset = 0
	syncUrl()
	itemsStore.fetchItems(getClusterUrls())
}

function clearHealthIncompatibleFilters() {
	itemsStore.filter.order_by = undefined
	itemsStore.filter.order_dir = undefined
	itemsStore.filter.adm_status = undefined
	itemsStore.filter.template_ids = undefined
	itemsStore.filter.labels = undefined
}

function applySidebarFilters(next: ItemSidebarFilterValue) {
	itemsStore.filter.monitored_by = next.monitored_by
	itemsStore.filter.adm_status = next.adm_status
	itemsStore.filter.states = next.states?.length ? [...next.states] : undefined
	itemsStore.filter.types = next.types?.length ? [...next.types] : undefined
	itemsStore.filter.host_ids = next.host_ids?.length ? [...next.host_ids] : undefined
	itemsStore.filter.endpoint_ids = next.endpoint_ids?.length ? [...next.endpoint_ids] : undefined
	itemsStore.filter.listener_ids = next.listener_ids?.length ? [...next.listener_ids] : undefined
	itemsStore.filter.template_ids = next.template_ids?.length ? [...next.template_ids] : undefined
	itemsStore.filter.labels = next.labels
	if (itemsStore.filter.states?.length) {
		clearHealthIncompatibleFilters()
	}
	onFilter()
}

let lastFetchedEndpointHostIds: string[] | undefined

function fetchEndpointsForHosts(
	urls: string[] | undefined,
	query?: string,
	hostIds?: string[],
	...rest: [selectedIds?: string[]]
) {
	lastFetchedEndpointHostIds = normalizeStringArray(hostIds)
	return itemsStore.fetchEndpoints(urls, query, hostIds, ...rest)
}

function onDraftHostsChange(hostIds?: string[], endpointIds?: string[]) {
	fetchEndpointsForHosts(getClusterUrls(), undefined, hostIds, endpointIds)
}

function onSearchHosts(query: string, selectedIds?: string[]) {
	itemsStore.fetchHosts(getClusterUrls(), query, selectedIds)
}

function onSearchEndpoints(query: string, hostIds?: string[], selectedIds?: string[]) {
	fetchEndpointsForHosts(getClusterUrls(), query, hostIds, selectedIds)
}

function onSearchListeners(query: string, selectedIds?: string[]) {
	itemsStore.fetchListeners(getClusterUrls(), query, selectedIds)
}

function onSearchTemplates(query: string, selectedIds?: string[]) {
	itemsStore.fetchFilterTemplates(getClusterUrls(), query, selectedIds)
}

function clearSidebarFilterFields() {
	itemsStore.filter.adm_status = undefined
	itemsStore.filter.states = undefined
	itemsStore.filter.monitored_by = undefined
	itemsStore.filter.types = undefined
	itemsStore.filter.host_ids = undefined
	itemsStore.filter.endpoint_ids = undefined
	itemsStore.filter.listener_ids = undefined
	itemsStore.filter.template_ids = undefined
	itemsStore.filter.labels = undefined
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0
	const hasScopedEndpoints = (lastFetchedEndpointHostIds?.length ?? 0) > 0
	clearSidebarFilterFields()
	if (hasScopedEndpoints) {
		fetchEndpointsForHosts(getClusterUrls(), undefined, undefined)
	}
	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	const hasScopedEndpoints = (lastFetchedEndpointHostIds?.length ?? 0) > 0
	itemsStore.filter.name = undefined
	lastFetchedName = ''
	clearSidebarFilterFields()
	filterSidebarRef.value?.resetDraft()
	if (hasScopedEndpoints) {
		fetchEndpointsForHosts(getClusterUrls(), undefined, undefined)
	}
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof itemUrlSync.readFromRoute>) {
	itemsStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	itemsStore.filter.adm_status = parsed.filters.adm_status
	itemsStore.filter.states = parsed.filters.states as ItemHealthFilterState[] | undefined
	itemsStore.filter.monitored_by = parsed.filters.monitored_by
	itemsStore.filter.types = parsed.filters.types as ItemType[] | undefined
	itemsStore.filter.host_ids = parsed.filters.host_ids
	itemsStore.filter.endpoint_ids = parsed.filters.endpoint_ids
	itemsStore.filter.listener_ids = parsed.filters.listener_ids
	itemsStore.filter.template_ids = parsed.filters.template_ids
	itemsStore.filter.labels = parsed.filters.labels
	itemsStore.pagination.currentPage = parsed.page
	itemsStore.pagination.rows = parsed.limit
	itemsStore.filter.limit = parsed.limit
	itemsStore.filter.offset = (parsed.page - 1) * parsed.limit
	itemsStore.filter.order_by = parsed.order_by as 'name' | undefined
	itemsStore.filter.order_dir = parsed.order_dir

	if (!itemsStore.filter.states?.length) return

	const hadConflict =
		hasHealthIncompatibleFilter.value ||
		Boolean(itemsStore.filter.order_by || itemsStore.filter.order_dir)
	clearHealthIncompatibleFilters()
	if (hadConflict) {
		syncUrl()
	}
}

itemUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	const hadHostFilter = (itemsStore.filter.host_ids?.length ?? 0) > 0
	const hasStaleEndpointHostScope = !areStringArraysEqual(
		lastFetchedEndpointHostIds,
		parsed.filters.host_ids
	)
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	const urls = getClusterUrls()
	itemsStore.fetchItems(urls)
	if (parsed.filters.host_ids?.length) {
		itemsStore.fetchHosts(urls, undefined, parsed.filters.host_ids)
	}
	if (
		parsed.filters.endpoint_ids?.length ||
		parsed.filters.host_ids?.length ||
		hadHostFilter ||
		hasStaleEndpointHostScope
	) {
		fetchEndpointsForHosts(
			urls,
			undefined,
			parsed.filters.host_ids,
			parsed.filters.endpoint_ids
		)
	}
	if (parsed.filters.listener_ids?.length) {
		itemsStore.fetchListeners(urls, undefined, parsed.filters.listener_ids)
	}
	if (itemsStore.filter.template_ids?.length) {
		itemsStore.fetchFilterTemplates(urls, undefined, itemsStore.filter.template_ids)
	}
})

onMounted(() => {
	const parsed = itemUrlSync.readFromRoute()
	applyRouteState(parsed)
	const urls = getClusterUrls()
	itemsStore.fetchItems(urls)
	itemsStore.fetchNodes(urls)
	itemsStore.fetchHosts(urls, undefined, parsed.filters.host_ids)
	fetchEndpointsForHosts(urls, undefined, itemsStore.filter.host_ids, parsed.filters.endpoint_ids)
	itemsStore.fetchListeners(urls, undefined, parsed.filters.listener_ids)
	itemsStore.fetchFilterTemplates(urls, undefined, itemsStore.filter.template_ids)
})

watchDebounced(
	() => itemsStore.filter.name,
	async (newName) => {
		const normalized = (newName ?? '').trim()
		if (normalized === lastFetchedName) return
		lastFetchedName = normalized
		onFilter()
	},
	{
		debounce: 500
	}
)

itemsStore.$onAction((context) => {
	if (context.name === 'fetchItems') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div data-testid="items-filter-toolbar" class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="itemsStore.filter.name"
					placeholder="Search by name..."
					class="pl-9 h-9 border-[#D8D9DB] dark:border-border rounded-md shadow-xs text-sm"
				/>
			</div>

			<UiButton
				:variant="activeSidebarFilterCount > 0 ? 'default' : 'outline'"
				size="sm"
				class="h-9 gap-2 shrink-0"
				:aria-expanded="isFilterSidebarOpen"
				@click="toggleFilterSidebar"
			>
				<UiIcon name="filter-outline" size="16px" />
				<span>Filters</span>
				<UiBadge
					v-if="activeSidebarFilterCount > 0"
					variant="secondary"
					class="h-5 px-1.5 text-xs font-medium bg-primary-foreground/20 text-primary-foreground border-transparent hover:bg-primary-foreground/20"
				>
					{{ activeSidebarFilterCount }}
				</UiBadge>
			</UiButton>

			<UiButton
				v-if="hasAnyActiveFilter"
				variant="ghost"
				size="sm"
				class="h-9 px-3 shrink-0 text-muted-foreground hover:text-foreground"
				@click="resetAllFilters"
			>
				<UiIcon name="close" size="16px" />
				<span>Reset</span>
			</UiButton>
		</div>

		<AppBulkActionBar
			v-if="effectiveSelectedCount > 0"
			:selected-count="effectiveSelectedCount"
			:total-count="itemsStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="item"
			plural-label="items"
			test-id="item-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<ItemsFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:nodes="itemsStore.selection.nodes"
				:types="itemsStore.selection.types ?? []"
				:hosts="itemsStore.selection.hosts ?? []"
				:endpoints="itemsStore.selection.endpoints ?? []"
				:listeners="itemsStore.selection.listeners ?? []"
				:templates="itemsStore.selection.filterTemplates"
				:loading-nodes="itemsStore.loading.nodes"
				:loading-hosts="itemsStore.loading.hosts"
				:loading-endpoints="itemsStore.loading.endpoints"
				:loading-listeners="itemsStore.loading.listeners"
				:loading-templates="itemsStore.loading.filterTemplates"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
				@hosts-change="onDraftHostsChange"
				@search-hosts="onSearchHosts"
				@search-endpoints="onSearchEndpoints"
				@search-listeners="onSearchListeners"
				@search-templates="onSearchTemplates"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					v-bind="{
						columns: headerTable,
						data: itemsStore.items,
						loading: itemsStore.loading.table,
						hasError: Boolean(itemsStore.tableError),
						pagination: itemsStore.pagination
					}"
					:selected="selectedItems"
					:selection-key="getItemKey"
					use-selection
					row-clickable
					@row-click="toggleModalDetail"
					:sort-key="itemsStore.filter.order_by ?? null"
					:sort-order="itemsStore.filter.order_dir ?? null"
					@update:selected="onUpdateSelected"
					@update:page="onChangePage"
					@update:sort="onSort"
				>
					<template #col.name="prop">
						<section class="flex items-center gap-2">
							<UiIcon
								:name="getIconFromState(getRowStats(prop.data)?.snapshot?.state)"
								size="20px"
								class="text-muted-foreground shrink-0"
							/>
							<div>
								<div class="whitespace-nowrap font-medium text-foreground">
									{{ prop.data.resolved_name || prop.data.name || '-' }}
								</div>
								<div class="text-xs text-muted-foreground">
									{{ formatSchedule(prop.data.resolved_schedule) }}
								</div>
							</div>
						</section>
					</template>

					<template #col.type="prop">
						<UiBadge
							v-if="prop.data.type"
							variant="secondary"
							class="font-normal text-xs uppercase tracking-wide"
						>
							{{ String(prop.data.type).replaceAll('_', ' ') }}
						</UiBadge>
						<span v-else class="text-muted-foreground">-</span>
					</template>

					<template #col.host_name="prop">
						<div class="whitespace-nowrap font-medium text-foreground">
							{{ prop.data.host_name ?? '-' }}
						</div>
						<span class="text-xs text-muted-foreground">{{
							prop.data.cluster_name
						}}</span>
					</template>

					<template #col.template="prop">
						<UiButton
							v-if="prop.data?.template_name"
							variant="link"
							size="sm"
							class="h-auto p-0 text-primary gap-1 font-normal"
							@click="navigateToItems(prop.data)"
						>
							<UiIcon name="format-list-bulleted" size="14px" />
							<span class="whitespace-nowrap">{{ prop.data?.template_name }}</span>
						</UiButton>
						<span v-else class="text-muted-foreground">-</span>
					</template>

					<template #col.resolved_adm_status="prop">
						<div class="flex flex-row whitespace-nowrap items-center gap-2">
							<div
								class="w-2.5 h-2.5 rounded-full shrink-0"
								:class="
									Number(prop.data.resolved_adm_status) === 1
										? 'bg-emerald-500'
										: 'bg-rose-500'
								"
							/>
							<span class="text-sm">
								{{
									Number(prop.data.resolved_adm_status) === 1
										? 'Active'
										: 'Inactive'
								}}
							</span>
						</div>
					</template>

					<template #col.health="prop">
						<section v-if="getRowStats(prop.data)?.snapshot">
							<div class="flex flex-row whitespace-nowrap items-center gap-1.5">
								<div
									class="w-2.5 h-2.5 rounded-full shrink-0"
									:class="
										STATE_META_MAP[
											getRowStats(prop.data)?.snapshot?.state ?? 'unknown'
										]?.dotClass ?? 'bg-slate-400'
									"
								/>
								<span class="font-medium text-xs uppercase">
									{{ getRowStats(prop.data)?.snapshot?.state }}
								</span>
							</div>
							<div class="text-xs text-muted-foreground mt-0.5">
								Last: {{ getRowStats(prop.data)?.snapshot?.last_attempt ?? '-' }}
							</div>
							<div class="text-xs font-medium text-foreground">
								Checks:
								{{ formatCount(getRowStats(prop.data)?.snapshot?.total_checks) }}
							</div>
						</section>
						<div
							v-else-if="getRowStats(prop.data)?.connectionIssue === 'reconnecting'"
							class="flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap"
						>
							<span
								class="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0"
							/>
							<span>Reconnecting</span>
						</div>
						<div
							v-else-if="getRowStats(prop.data)?.connectionIssue === 'disconnected'"
							class="flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap"
						>
							<span class="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
							<span>Offline</span>
						</div>
						<div
							v-else-if="getRowStats(prop.data)?.isPending"
							class="space-y-1.5 py-0.5"
						>
							<div class="h-3 w-16 rounded bg-muted animate-pulse" />
							<div class="h-2.5 w-24 rounded bg-muted animate-pulse" />
						</div>
						<span v-else class="text-muted-foreground">-</span>
					</template>

					<template #col.output="prop">
						<section
							v-if="getRowStats(prop.data)?.snapshot"
							class="text-xs space-y-0.5"
						>
							<div>
								Records:
								{{ formatCount(getRowStats(prop.data)?.snapshot?.total_records) }}
							</div>
							<div>
								Dropped:
								{{ formatCount(getRowStats(prop.data)?.snapshot?.total_dropped) }}
							</div>
							<div>
								Fails:
								{{ formatCount(getRowStats(prop.data)?.snapshot?.total_failures) }}
							</div>
						</section>
						<div
							v-else-if="getRowStats(prop.data)?.isPending"
							class="space-y-1.5 py-0.5"
						>
							<div class="h-2.5 w-20 rounded bg-muted animate-pulse" />
							<div class="h-2.5 w-16 rounded bg-muted animate-pulse" />
						</div>
						<span v-else class="text-muted-foreground">-</span>
					</template>

					<template #col.action="prop">
						<div class="flex flex-row justify-end">
							<UiDropdownMenu>
								<UiDropdownMenuTrigger as-child>
									<UiButton
										variant="ghost"
										size="icon"
										class="h-8 w-8 text-muted-foreground hover:text-foreground"
									>
										<UiIcon name="dots-vertical" size="18px" />
									</UiButton>
								</UiDropdownMenuTrigger>

								<UiDropdownMenuContent align="end" class="w-44">
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="toggleModalDetail(prop.data)"
									>
										<UiIcon name="eye-outline" size="16px" />
										<span>View Detail</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="toggleDrawer(prop.data)"
									>
										<UiIcon name="chart-line" size="16px" />
										<span>View Stats</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										v-show="prop.data.type === 'listener'"
										@click="
											itemsStore.toggleItemIpStatsModal(
												prop.data.item_id,
												getClusterUrls()
											)
										"
									>
										<UiIcon name="ip-network-outline" size="16px" />
										<span>Ip Stats</span>
									</UiDropdownMenuItem>
									<UiTooltipProvider
										v-if="getItemExecuteDisabledReason(prop.data)"
										:delay-duration="200"
									>
										<UiTooltip>
											<UiTooltipTrigger as-child>
												<div class="w-full">
													<UiDropdownMenuItem
														class="gap-2 opacity-50 cursor-not-allowed"
														disabled
													>
														<UiIcon
															name="play-circle-outline"
															size="16px"
														/>
														<span>Execute Now</span>
													</UiDropdownMenuItem>
												</div>
											</UiTooltipTrigger>
											<UiTooltipContent side="left" class="max-w-56">
												{{ getItemExecuteDisabledReason(prop.data) }}
											</UiTooltipContent>
										</UiTooltip>
									</UiTooltipProvider>
									<UiDropdownMenuItem
										v-else
										class="cursor-pointer gap-2 text-emerald-600 focus:text-emerald-700 focus:bg-emerald-500/10 dark:text-emerald-400 dark:focus:text-emerald-300"
										@click="itemsStore.openExecuteModal(prop.data)"
									>
										<UiIcon name="play-circle-outline" size="16px" />
										<span>Execute Now</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											itemsStore.toggleItemsModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Item</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											itemsStore.toggleItemsModalForm(
												true,
												FormMode.CLONE,
												prop.data
											)
										"
									>
										<UiIcon name="content-copy" size="16px" />
										<span>Clone Item</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuSeparator />
									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Item</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalItemsForm v-if="itemsStore.itemsModalShow" />
	<ModalItemsTemplateForm v-if="itemsStore.itemsTemplateModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:item="itemsStore.currentItem ?? null"
		:prevent-close="itemsStore.executeModalShow"
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
		@execute="itemsStore.openExecuteModal($event)"
	/>

	<IpStatsModal
		v-if="itemsStore.itemIpStatsModalShow && itemsStore.selectedItemId"
		:showModal="itemsStore.itemIpStatsModalShow"
		@update:showModal="itemsStore.toggleItemIpStatsModal(null)"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Item Status"
		singular-label="item"
		plural-label="items"
		radio-name="bulk_item_status"
		:options="itemBulkStatusOptions"
		@dismiss="showBulkStatusModal = false"
		@confirm="onConfirmBulkStatus"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
	white-space: nowrap;
}
</style>
