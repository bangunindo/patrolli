<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { countActiveSidebarFilters } from '@/app/helpers/filter.helper'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useFilterSidebar } from '@/composables/useFilterSidebar'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { FormMode } from '@@/shared/types/app.type'
import { EndpointType, type IEndpoint } from '@@/shared/types/endpoint.type'
import { watchDebounced } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import EndpointFilterSidebar, {
	type EndpointSidebarFilterValue
} from '@/components/configuration/endpoint/FilterSidebar.vue'
import ModalDetail from '@/components/configuration/endpoint/ModalDetail.vue'
import ModalEndpointForm from '@/components/configuration/endpoint/ModalForm.vue'

const route = useRoute()
const endpointsStore = useEndpointsStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Endpoint')

const endpointUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		types: { type: 'string[]', allowed: Object.values(EndpointType) },
		host_ids: { type: 'string[]' }
	},
	{
		allowedSortKeys: ['name', 'adm_status']
	}
)

function syncUrl() {
	endpointUrlSync.syncToRoute({
		filters: {
			name: endpointsStore.filter.name,
			adm_status: endpointsStore.filter.adm_status,
			types: endpointsStore.filter.types,
			host_ids: endpointsStore.filter.host_ids
		},
		page: endpointsStore.pagination.currentPage,
		limit: endpointsStore.pagination.rows,
		order_by: endpointsStore.filter.order_by,
		order_dir: endpointsStore.filter.order_dir
	})
}

const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const { endpoints, endpointModalShow } = storeToRefs(endpointsStore)

const showModalDetail = ref<boolean>(false)

const getEndpointKey = (endpoint: IEndpoint) =>
	makeClusterCompositeKey(endpoint.endpoint_id, endpoint.cluster_url)

const {
	selectedItems: selectedEndpoints,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedEndpointKey,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage: refetchEndpointsAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IEndpoint>({
	items: () => endpointsStore.endpoints,
	totalRecords: () => endpointsStore.pagination.totalRecords,
	getKey: getEndpointKey,
	fetchAllMatching: () => endpointsStore.fetchAllMatchingEndpoints(getClusterUrls()),
	singularLabel: 'endpoint',
	pluralLabel: 'endpoints',
	updateStatus: (targets, status, onProgress) =>
		endpointsStore.bulkUpdateEndpointStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => endpointsStore.bulkDeleteEndpoints(targets, onProgress),
	paginationClamp: {
		fetchPage: () => endpointsStore.fetchEndpoints(getClusterUrls()),
		hasError: () => Boolean(endpointsStore.tableError),
		pagination: endpointsStore.pagination,
		setOffset: (offset) => {
			endpointsStore.filter.offset = offset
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
		key: 'host_name',
		title: 'Host'
	},
	{
		key: 'adm_status',
		title: 'Status',
		sortable: true
	},
	{
		key: 'type',
		title: 'Type'
	}
]

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	endpointsStore.pagination.currentPage = payload.page
	endpointsStore.pagination.rows = payload.limit
	if (
		endpointsStore.filter.offset !== payload.offset ||
		endpointsStore.filter.limit !== payload.limit
	) {
		endpointsStore.filter.limit = payload.limit
		endpointsStore.filter.offset = payload.offset
		syncUrl()
		endpointsStore.fetchEndpoints(getClusterUrls())
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	endpointsStore.filter.order_by = payload.key ?? undefined
	endpointsStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	endpointsStore.fetchEndpoints(getClusterUrls())
}

function toggleModalDetail(endpoint: IEndpoint | null = null) {
	endpointsStore.currentEndpoint = endpoint
	showModalDetail.value = Boolean(endpoint)
}

async function onEditFromDetail(endpoint: IEndpoint) {
	if (!(await confirmEdit(endpoint.name))) return
	showModalDetail.value = false
	endpointsStore.toggleEndpointModalForm(true, FormMode.UPDATE, endpoint)
}

function toggleModalDelete(endpoint: IEndpoint | null = null) {
	if (!endpoint) return

	void confirm({
		title: 'Delete Endpoint',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this endpoint?\nEndpoint: ${endpoint.name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const clusterUrl = endpoint.cluster_url
			const targetKey = getEndpointKey(endpoint)
			const res = await endpointsStore.deleteEndpoint(
				endpoint.endpoint_id ?? '',
				clusterUrl ? [clusterUrl] : undefined
			)
			if (res?.success === false) return
			removeSelectedEndpointKey(targetKey)
			await refetchEndpointsAndClampPage()
		}
	})
}

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof EndpointFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<EndpointSidebarFilterValue>(() => ({
	adm_status: endpointsStore.filter.adm_status,
	types: endpointsStore.filter.types,
	host_ids: endpointsStore.filter.host_ids
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(endpointsStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

let lastFetchedName = endpointsStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (endpointsStore.filter.name ?? '').trim()
	clearSelection()
	endpointsStore.pagination.currentPage = 1
	endpointsStore.filter.offset = 0
	syncUrl()
	endpointsStore.fetchEndpoints(getClusterUrls())
}

function onSearchHosts(query: string, selectedIds?: string[]) {
	endpointsStore.fetchHosts(getClusterUrls(), query, selectedIds)
}

function applySidebarFilters(next: EndpointSidebarFilterValue) {
	endpointsStore.filter.adm_status = next.adm_status
	endpointsStore.filter.types = next.types?.length ? [...next.types] : undefined
	endpointsStore.filter.host_ids = next.host_ids?.length ? [...next.host_ids] : undefined
	onFilter()
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0

	endpointsStore.filter.adm_status = undefined
	endpointsStore.filter.types = undefined
	endpointsStore.filter.host_ids = undefined

	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	endpointsStore.filter.name = undefined
	lastFetchedName = ''
	endpointsStore.filter.adm_status = undefined
	endpointsStore.filter.types = undefined
	endpointsStore.filter.host_ids = undefined
	filterSidebarRef.value?.resetDraft()
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof endpointUrlSync.readFromRoute>) {
	endpointsStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	endpointsStore.filter.adm_status = parsed.filters.adm_status
	endpointsStore.filter.types = parsed.filters.types as EndpointType[] | undefined
	endpointsStore.filter.host_ids = parsed.filters.host_ids
	endpointsStore.pagination.currentPage = parsed.page
	endpointsStore.pagination.rows = parsed.limit
	endpointsStore.filter.limit = parsed.limit
	endpointsStore.filter.offset = (parsed.page - 1) * parsed.limit
	endpointsStore.filter.order_by = parsed.order_by
	endpointsStore.filter.order_dir = parsed.order_dir
}

endpointUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	const urls = getClusterUrls()
	endpointsStore.fetchEndpoints(urls)
	if (parsed.filters.host_ids?.length) {
		endpointsStore.fetchHosts(urls, undefined, parsed.filters.host_ids)
	}
})

onMounted(() => {
	const parsed = endpointUrlSync.readFromRoute()
	applyRouteState(parsed)
	const urls = getClusterUrls()
	endpointsStore.fetchEndpoints(urls)
	endpointsStore.fetchHosts(urls, undefined, parsed.filters.host_ids)
})

watchDebounced(
	() => endpointsStore.filter.name,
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

endpointsStore.$onAction((context) => {
	if (context.name === 'fetchEndpoints') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div data-testid="endpoint-filter-toolbar" class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="endpointsStore.filter.name"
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
			:total-count="endpointsStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="endpoint"
			plural-label="endpoints"
			test-id="endpoint-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<EndpointFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:types="endpointsStore.selection.types"
				:hosts="endpointsStore.selection.hosts"
				:loading-hosts="endpointsStore.loading.hosts"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
				@search-hosts="onSearchHosts"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					v-bind="{
						columns: headerTable,
						data: endpoints,
						loading: endpointsStore.loading.table,
						hasError: Boolean(endpointsStore.tableError),
						pagination: endpointsStore.pagination
					}"
					:selected="selectedEndpoints"
					:selection-key="getEndpointKey"
					use-selection
					row-clickable
					@row-click="toggleModalDetail"
					:sort-key="endpointsStore.filter.order_by ?? null"
					:sort-order="endpointsStore.filter.order_dir ?? null"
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
									prop.data.adm_status === 1 ? 'bg-emerald-500' : 'bg-rose-500'
								"
							></div>
							<div class="text-sm">
								{{ prop.data.adm_status === 1 ? 'Active' : 'Inactive' }}
							</div>
						</div>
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
											endpointsStore.toggleEndpointModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Endpoint</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											endpointsStore.toggleEndpointModalForm(
												true,
												FormMode.CLONE,
												prop.data
											)
										"
									>
										<UiIcon name="content-copy" size="16px" />
										<span>Clone Endpoint</span>
									</UiDropdownMenuItem>
									<UiDropdownMenuSeparator />
									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Endpoint</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalEndpointForm v-if="endpointModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:endpoint="endpointsStore.currentEndpoint ?? null"
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Endpoint Status"
		singular-label="endpoint"
		plural-label="endpoints"
		radio-name="bulk_endpoint_status"
		@dismiss="showBulkStatusModal = false"
		@confirm="onConfirmBulkStatus"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
