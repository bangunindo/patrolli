<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { useTemplateItemsStore } from '@/stores/template-items.store'

import appHelper from '@/app/helpers/app.helper'
import { countActiveSidebarFilters } from '@/app/helpers/filter.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { formatSchedule } from '@/app/helpers/schedule.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus, { type IBulkStatusOption } from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import TemplateItemsFilterSidebar, {
	type TemplateItemsSidebarFilterValue
} from '@/components/configuration/template-items/FilterSidebar.vue'
import ModalDetail from '@/components/configuration/template-items/ModalDetail.vue'
import ModalForm from '@/components/configuration/template-items/ModalForm.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useFilterSidebar } from '@/composables/useFilterSidebar'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { FormMode } from '@@/shared/types/app.type'
import { ItemType, type IItem, type IItems } from '@@/shared/types/item.type'
import { watchDebounced } from '@vueuse/core'
import { useRoute } from 'vue-router'

const route = useRoute()
const templateItemsStore = useTemplateItemsStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Template Item')
const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const templateItemUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		types: { type: 'string[]', allowed: Object.values(ItemType) },
		labels: { type: 'json-object' }
	},
	{
		allowedSortKeys: ['name']
	}
)

function syncUrl() {
	templateItemUrlSync.syncToRoute({
		filters: {
			name: templateItemsStore.filter.name,
			adm_status: templateItemsStore.filter.adm_status,
			types: templateItemsStore.filter.types,
			labels: templateItemsStore.filter.labels
		},
		page: templateItemsStore.pagination.currentPage,
		limit: templateItemsStore.pagination.rows,
		order_by: templateItemsStore.filter.order_by,
		order_dir: templateItemsStore.filter.order_dir
	})
}

const showModalDetail = ref<boolean>(false)

const getItemKey = (item: IItems) => makeClusterCompositeKey(item.item_id, item.cluster_url)

const templateItemBulkStatusOptions: IBulkStatusOption[] = [
	{
		value: 1,
		label: 'Active',
		description: 'Enable monitoring for selected template items',
		dotClass: 'bg-emerald-500'
	},
	{
		value: 0,
		label: 'Inactive',
		description: 'Disable monitoring for selected template items',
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
	items: () => templateItemsStore.items,
	totalRecords: () => templateItemsStore.pagination.totalRecords,
	getKey: getItemKey,
	fetchAllMatching: () => templateItemsStore.fetchAllMatchingItems(getClusterUrls()),
	singularLabel: 'template item',
	pluralLabel: 'template items',
	updateStatus: (targets, status, onProgress) =>
		templateItemsStore.bulkUpdateItemStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => templateItemsStore.bulkDeleteItems(targets, onProgress),
	paginationClamp: {
		fetchPage: () => fetchItems(),
		hasError: () => Boolean(templateItemsStore.tableError),
		pagination: templateItemsStore.pagination,
		setOffset: (offset) => {
			templateItemsStore.filter.offset = offset
		},
		syncUrl
	}
})

const headerTable = [
	{
		key: 'resolved_name',
		title: 'Name',
		sortable: true
	},
	{
		key: 'resolved_schedule',
		title: 'Schedule'
	},
	{
		key: 'type',
		title: 'Type'
	},
	{
		key: 'resolved_adm_status',
		title: 'Status'
	},
	{
		key: 'resolved_outputs',
		title: 'Output'
	}
]

function onChangePage(payload: { offset: number; limit: number; page: number }) {
	templateItemsStore.pagination.currentPage = payload.page
	templateItemsStore.pagination.rows = payload.limit
	if (
		templateItemsStore.filter.offset !== payload.offset ||
		templateItemsStore.filter.limit !== payload.limit
	) {
		templateItemsStore.filter.limit = payload.limit
		templateItemsStore.filter.offset = payload.offset
		syncUrl()
		fetchItems()
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	templateItemsStore.filter.order_by = payload.key === 'resolved_name' ? 'name' : undefined
	templateItemsStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	fetchItems()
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
		await templateItemsStore.fetchItemById(
			item.item_id,
			item.cluster_url ? [item.cluster_url] : undefined
		)
	} else {
		showModalDetail.value = false
		cancelDetailCleanup()
		detailCloseTimer = setTimeout(() => {
			detailCloseTimer = null
			templateItemsStore.currentItem = null
		}, 300)
	}
}

async function onEditFromDetail(item: IItem) {
	if (!(await confirmEdit(item.name || item.resolved_name))) return
	cancelDetailCleanup()
	showModalDetail.value = false
	templateItemsStore.toggleItemsModalForm(true, FormMode.UPDATE, item)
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
			const urls = getClusterUrls()
			const targetKey = getItemKey(item)
			const res = await templateItemsStore.deleteItem(item.item_id ?? '', urls)
			if (res?.success === false) return
			removeSelectedItemKey(targetKey)
			await refetchItemsAndClampPage()
		}
	})
}

async function fetchItems() {
	await templateItemsStore.fetchItems(getClusterUrls())
}

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof TemplateItemsFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<TemplateItemsSidebarFilterValue>(() => ({
	adm_status: templateItemsStore.filter.adm_status,
	types: templateItemsStore.filter.types,
	labels: templateItemsStore.filter.labels
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(templateItemsStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

let lastFetchedName = templateItemsStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (templateItemsStore.filter.name ?? '').trim()
	clearSelection()
	templateItemsStore.pagination.currentPage = 1
	templateItemsStore.filter.offset = 0
	syncUrl()
	fetchItems()
}

function applySidebarFilters(next: TemplateItemsSidebarFilterValue) {
	templateItemsStore.filter.adm_status = next.adm_status
	templateItemsStore.filter.types = next.types?.length ? [...next.types] : undefined
	templateItemsStore.filter.labels = next.labels
	onFilter()
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0

	templateItemsStore.filter.adm_status = undefined
	templateItemsStore.filter.types = undefined
	templateItemsStore.filter.labels = undefined

	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	templateItemsStore.filter.name = undefined
	lastFetchedName = ''
	templateItemsStore.filter.adm_status = undefined
	templateItemsStore.filter.types = undefined
	templateItemsStore.filter.labels = undefined
	filterSidebarRef.value?.resetDraft()
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof templateItemUrlSync.readFromRoute>) {
	templateItemsStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	templateItemsStore.filter.adm_status = parsed.filters.adm_status
	templateItemsStore.filter.types = parsed.filters.types as ItemType[] | undefined
	templateItemsStore.filter.labels = parsed.filters.labels
	templateItemsStore.pagination.currentPage = parsed.page
	templateItemsStore.pagination.rows = parsed.limit
	templateItemsStore.filter.limit = parsed.limit
	templateItemsStore.filter.offset = (parsed.page - 1) * parsed.limit
	templateItemsStore.filter.order_by = parsed.order_by as 'name' | undefined
	templateItemsStore.filter.order_dir = parsed.order_dir
}

templateItemUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	fetchItems()
})

onMounted(() => {
	applyRouteState(templateItemUrlSync.readFromRoute())
	fetchItems()
})

watchDebounced(
	() => templateItemsStore.filter.name,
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

templateItemsStore.$onAction((context) => {
	if (context.name === 'fetchItems') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div
			data-testid="template-items-filter-toolbar"
			class="shrink-0 flex items-center gap-3 w-full"
		>
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="templateItemsStore.filter.name"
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
			:total-count="templateItemsStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="template item"
			plural-label="template items"
			test-id="template-item-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<TemplateItemsFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:types="templateItemsStore.selection.types ?? []"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					v-bind="{
						columns: headerTable,
						data: templateItemsStore.items,
						loading: templateItemsStore.loading.table,
						hasError: Boolean(templateItemsStore.tableError),
						pagination: templateItemsStore.pagination
					}"
					:selected="selectedItems"
					:selection-key="getItemKey"
					use-selection
					row-clickable
					@row-click="toggleModalDetail"
					:sort-key="
						templateItemsStore.filter.order_by === 'name' ? 'resolved_name' : null
					"
					:sort-order="templateItemsStore.filter.order_dir ?? null"
					@update:selected="onUpdateSelected"
					@update:page="onChangePage"
					@update:sort="onSort"
				>
					<template #col.resolved_name="prop">
						<div class="whitespace-nowrap font-medium text-foreground">
							{{ prop.data.resolved_name || prop.data.name || '-' }}
						</div>
						<span class="text-xs text-muted-foreground">{{
							prop.data.cluster_name
						}}</span>
					</template>

					<template #col.resolved_schedule="prop">
						<div class="whitespace-nowrap">
							<UiBadge
								v-if="prop.data.resolved_schedule"
								variant="outline"
								class="font-normal text-xs"
							>
								{{ formatSchedule(prop.data.resolved_schedule) }}
							</UiBadge>
							<span v-else class="text-muted-foreground">-</span>
						</div>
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

					<template #col.resolved_adm_status="prop">
						<div class="flex flex-row whitespace-nowrap gap-2 items-center">
							<div
								class="w-2.5 h-2.5 rounded-full shrink-0"
								:class="
									Number(prop.data.resolved_adm_status) === 1
										? 'bg-emerald-500'
										: 'bg-rose-500'
								"
							/>
							<div class="text-sm">
								{{
									Number(prop.data.resolved_adm_status) === 1
										? 'Active'
										: 'Inactive'
								}}
							</div>
						</div>
					</template>

					<template #col.resolved_outputs="prop">
						<span>{{
							prop.data.resolved_outputs
								? prop.data.resolved_outputs?.length || 0
								: '-'
						}}</span>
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

								<UiDropdownMenuContent align="end" class="w-48">
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="toggleModalDetail(prop.data)"
									>
										<UiIcon name="eye-outline" size="16px" />
										<span>View Detail</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											templateItemsStore.toggleItemsModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Template Item</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuSeparator />
									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Template Item</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalForm v-if="templateItemsStore.itemsModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:item="templateItemsStore.currentItem ?? null"
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Template Item Status"
		singular-label="template item"
		plural-label="template items"
		radio-name="bulk_template_item_status"
		:options="templateItemBulkStatusOptions"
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
