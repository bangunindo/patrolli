<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import { storeToRefs } from 'pinia'

import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { countActiveSidebarFilters } from '@/app/helpers/filter.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ListenerFilterSidebar, {
	type ListenerSidebarFilterValue
} from '@/components/configuration/listener/FilterSidebar.vue'
import ModalDetail from '@/components/configuration/listener/ModalDetail.vue'
import ModalListenerForm from '@/components/configuration/listener/ModalForm.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useFilterSidebar } from '@/composables/useFilterSidebar'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useListenerStore } from '@/stores/listeners.store'
import { FormMode } from '@@/shared/types/app.type'
import { ListenerType, type IListener } from '@@/shared/types/listener.type'
import { watchDebounced } from '@vueuse/core'

const route = useRoute()
const listenersStore = useListenerStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Listener')

const listenerUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		types: { type: 'string[]', allowed: Object.values(ListenerType) },
		labels: { type: 'json-object' }
	},
	{
		allowedSortKeys: ['name', 'adm_status']
	}
)

function syncUrl() {
	listenerUrlSync.syncToRoute({
		filters: {
			name: listenersStore.filter.name,
			adm_status: listenersStore.filter.adm_status,
			types: listenersStore.filter.types,
			labels: listenersStore.filter.labels
		},
		page: listenersStore.pagination.currentPage,
		limit: listenersStore.pagination.rows,
		order_by: listenersStore.filter.order_by,
		order_dir: listenersStore.filter.order_dir
	})
}

const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const { listenerModalShow } = storeToRefs(listenersStore)

const showModalDetail = ref<boolean>(false)

const getListenerKey = (listener: IListener) =>
	makeClusterCompositeKey(listener.listener_id, listener.cluster_url)

const {
	selectedItems: selectedListeners,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedListenerKey,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage: refetchListenersAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IListener>({
	items: () => listenersStore.listeners,
	totalRecords: () => listenersStore.pagination.totalRecords,
	getKey: getListenerKey,
	fetchAllMatching: () => listenersStore.fetchAllMatchingListeners(getClusterUrls()),
	singularLabel: 'listener',
	pluralLabel: 'listeners',
	updateStatus: (targets, status, onProgress) =>
		listenersStore.bulkUpdateListenerStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => listenersStore.bulkDeleteListeners(targets, onProgress),
	paginationClamp: {
		fetchPage: () => listenersStore.fetchListeners(getClusterUrls()),
		hasError: () => Boolean(listenersStore.tableError),
		pagination: listenersStore.pagination,
		setOffset: (offset) => {
			listenersStore.filter.offset = offset
		},
		syncUrl
	}
})

const headerTable = [
	{
		key: 'name',
		title: 'Name',
		sortable: true
	},
	{
		key: 'adm_status',
		title: 'Status',
		sortable: true
	},
	{
		key: 'labels',
		title: 'Labels'
	},
	{
		key: 'worker_count',
		title: 'Worker Count'
	},
	{
		key: 'type',
		title: 'Type'
	}
]

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	listenersStore.pagination.currentPage = payload.page
	listenersStore.pagination.rows = payload.limit
	if (
		listenersStore.filter.offset !== payload.offset ||
		listenersStore.filter.limit !== payload.limit
	) {
		listenersStore.filter.limit = payload.limit
		listenersStore.filter.offset = payload.offset
		syncUrl()
		listenersStore.fetchListeners(getClusterUrls())
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	listenersStore.filter.order_by = payload.key ?? undefined
	listenersStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	listenersStore.fetchListeners(getClusterUrls())
}

function toggleModalDetail(listener: IListener | null = null) {
	listenersStore.currentListener = listener
	showModalDetail.value = Boolean(listener)
}

async function onEditFromDetail(listener: IListener) {
	if (!(await confirmEdit(listener.name))) return
	showModalDetail.value = false
	listenersStore.toggleListenerModalForm(true, FormMode.UPDATE, listener)
}

function toggleModalDelete(listener: IListener | null = null) {
	if (!listener) return

	void confirm({
		title: 'Delete Listener',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this listener?\nListener: ${listener.name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const clusterUrl = listener.cluster_url
			const targetKey = getListenerKey(listener)
			const res = await listenersStore.deleteListener(
				listener.listener_id ?? '',
				clusterUrl ? [clusterUrl] : undefined
			)
			if (res?.success === false) return
			removeSelectedListenerKey(targetKey)
			await refetchListenersAndClampPage()
		}
	})
}

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof ListenerFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<ListenerSidebarFilterValue>(() => ({
	adm_status: listenersStore.filter.adm_status,
	types: listenersStore.filter.types,
	labels: listenersStore.filter.labels
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(listenersStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

let lastFetchedName = listenersStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (listenersStore.filter.name ?? '').trim()
	clearSelection()
	listenersStore.pagination.currentPage = 1
	listenersStore.filter.offset = 0
	syncUrl()
	listenersStore.fetchListeners(getClusterUrls())
}

function applySidebarFilters(next: ListenerSidebarFilterValue) {
	listenersStore.filter.adm_status = next.adm_status
	listenersStore.filter.types = next.types?.length ? [...next.types] : undefined
	listenersStore.filter.labels = next.labels
	onFilter()
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0

	listenersStore.filter.adm_status = undefined
	listenersStore.filter.types = undefined
	listenersStore.filter.labels = undefined

	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	listenersStore.filter.name = undefined
	lastFetchedName = ''
	listenersStore.filter.adm_status = undefined
	listenersStore.filter.types = undefined
	listenersStore.filter.labels = undefined
	filterSidebarRef.value?.resetDraft()
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof listenerUrlSync.readFromRoute>) {
	listenersStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	listenersStore.filter.adm_status = parsed.filters.adm_status
	listenersStore.filter.types = parsed.filters.types as ListenerType[] | undefined
	listenersStore.filter.labels = parsed.filters.labels
	listenersStore.pagination.currentPage = parsed.page
	listenersStore.pagination.rows = parsed.limit
	listenersStore.filter.limit = parsed.limit
	listenersStore.filter.offset = (parsed.page - 1) * parsed.limit
	listenersStore.filter.order_by = parsed.order_by
	listenersStore.filter.order_dir = parsed.order_dir
}

listenerUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	listenersStore.fetchListeners(getClusterUrls())
})

onMounted(() => {
	applyRouteState(listenerUrlSync.readFromRoute())
	listenersStore.fetchListeners(getClusterUrls())
})

watchDebounced(
	() => listenersStore.filter.name,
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

listenersStore.$onAction((context) => {
	if (context.name === 'fetchListeners') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div data-testid="listener-filter-toolbar" class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="listenersStore.filter.name"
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
			:total-count="listenersStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="listener"
			plural-label="listeners"
			test-id="listener-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<ListenerFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:types="listenersStore.selection.types"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					:columns="headerTable"
					:data="listenersStore.listeners"
					:loading="listenersStore.loading.table"
					:has-error="Boolean(listenersStore.tableError)"
					:pagination="listenersStore.pagination"
					:selected="selectedListeners"
					:selection-key="getListenerKey"
					use-selection
					row-clickable
					@row-click="toggleModalDetail"
					:sort-key="listenersStore.filter.order_by ?? null"
					:sort-order="listenersStore.filter.order_dir ?? null"
					@update:selected="onUpdateSelected"
					@update:page="onChangePage"
					@update:sort="onSort"
				>
					<template #col.name="prop">
						<div class="font-semibold">{{ prop.data.name }}</div>
						<span class="text-xs text-muted-foreground">{{
							prop.data.cluster_name
						}}</span>
					</template>

					<template #col.adm_status="prop">
						<div class="flex flex-row flex-wrap gap-2 items-center">
							<div
								class="w-2.5 h-2.5 rounded-full"
								:class="
									Number(prop.data.adm_status) === 1
										? 'bg-emerald-500'
										: 'bg-rose-500'
								"
							></div>
							<div class="text-sm">
								{{ Number(prop.data.adm_status) === 1 ? 'Active' : 'Inactive' }}
							</div>
						</div>
					</template>
					<template #col.labels="prop">
						<AppTableLabels :labels="prop.data.labels" />
					</template>
					<template #col.type="prop">
						<UiBadge
							v-if="prop.data.config?.type"
							variant="secondary"
							class="font-normal text-xs uppercase tracking-wide"
						>
							{{ prop.data.config.type }}
						</UiBadge>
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
										@click="
											listenersStore.toggleListenerModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Listener</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											listenersStore.toggleListenerModalForm(
												true,
												FormMode.CLONE,
												prop.data
											)
										"
									>
										<UiIcon name="content-copy" size="16px" />
										<span>Clone Listener</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuSeparator />
									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Listener</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalListenerForm v-if="listenerModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:listener="listenersStore.currentListener ?? null"
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Listener Status"
		singular-label="listener"
		plural-label="listeners"
		radio-name="bulk_listener_status"
		@dismiss="showBulkStatusModal = false"
		@confirm="onConfirmBulkStatus"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
