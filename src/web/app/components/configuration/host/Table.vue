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
import { useHostsStore } from '@/stores/hosts.store'
import { FormMode } from '@@/shared/types/app.type'
import type { IHost } from '@@/shared/types/host.type'
import { watchDebounced } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'

import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus, { type IBulkStatusOption } from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import HostFilterSidebar, {
	type HostSidebarFilterValue
} from '@/components/configuration/host/FilterSidebar.vue'
import ModalBulkTemplates from '@/components/configuration/host/ModalBulkTemplates.vue'
import ModalDetail from '@/components/configuration/host/ModalDetail.vue'
import ModalHostForm from '@/components/configuration/host/ModalForm.vue'

const route = useRoute()
const hostsStore = useHostsStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Host')
const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const hostUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		monitored_by: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		labels: { type: 'json-object' },
		template_ids: { type: 'string[]' }
	},
	{
		allowedSortKeys: ['name']
	}
)

function syncUrl() {
	hostUrlSync.syncToRoute({
		filters: {
			name: hostsStore.filter.name,
			monitored_by: hostsStore.filter.monitored_by,
			adm_status: hostsStore.filter.adm_status,
			labels: hostsStore.filter.labels,
			template_ids: hostsStore.filter.template_ids
		},
		page: hostsStore.pagination.currentPage,
		limit: hostsStore.pagination.rows,
		order_by: hostsStore.filter.order_by,
		order_dir: hostsStore.filter.order_dir
	})
}

const getHostKey = (host: IHost) => makeClusterCompositeKey(host.host_id, host.cluster_url)

const showModalDetail = ref<boolean>(false)
const showBulkTemplatesModal = ref<boolean>(false)
const bulkTemplatesTargetHosts = ref<IHost[]>([])

const hostBulkStatusOptions: IBulkStatusOption[] = [
	{
		value: 1,
		label: 'Active',
		description: 'Enable monitoring for selected hosts',
		dotClass: 'bg-emerald-500'
	},
	{
		value: 0,
		label: 'Inactive',
		description: 'Disable monitoring for selected hosts',
		dotClass: 'bg-rose-500'
	}
]

const {
	selectedItems: selectedHosts,
	selectAllPages,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedHostKey,
	narrowToItems: narrowSelectedHosts,
	resolveTargets: resolveTargetHosts,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage: refetchHostsAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IHost>({
	items: () => hostsStore.hosts,
	totalRecords: () => hostsStore.pagination.totalRecords,
	getKey: getHostKey,
	fetchAllMatching: () => hostsStore.fetchAllMatchingHosts(getClusterUrls()),
	singularLabel: 'host',
	pluralLabel: 'hosts',
	updateStatus: (targets, status, onProgress) =>
		hostsStore.bulkUpdateHostStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => hostsStore.bulkDeleteHosts(targets, onProgress),
	paginationClamp: {
		fetchPage: () => hostsStore.fetchHosts(getClusterUrls()),
		hasError: () => Boolean(hostsStore.tableError),
		pagination: hostsStore.pagination,
		setOffset: (offset) => {
			hostsStore.filter.offset = offset
		},
		syncUrl
	}
})

function toggleModalDetail(host: IHost | null = null) {
	hostsStore.currentHost = host
	showModalDetail.value = Boolean(host)
}

const headerTable = [
	{
		key: 'name',
		title: 'Host Name',
		sortable: true
	},
	{
		key: 'adm_status',
		title: 'Status'
	},
	{
		key: 'labels',
		title: 'Labels'
	},
	{
		key: 'templates',
		title: 'Templates'
	},
	{
		key: 'item_count',
		title: 'Item Count'
	},
	{
		key: 'monitored_by_node_name',
		title: 'Cluster Node'
	}
]

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	hostsStore.pagination.currentPage = payload.page
	hostsStore.pagination.rows = payload.limit
	if (hostsStore.filter.offset !== payload.offset || hostsStore.filter.limit !== payload.limit) {
		hostsStore.filter.limit = payload.limit
		hostsStore.filter.offset = payload.offset
		syncUrl()
		hostsStore.fetchHosts(getClusterUrls())
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	hostsStore.filter.order_by = (payload.key as 'name' | undefined) ?? undefined
	hostsStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	hostsStore.fetchHosts(getClusterUrls())
}

async function onEditFromDetail(host: IHost) {
	if (!(await confirmEdit(host.name))) return
	showModalDetail.value = false
	hostsStore.toggleHostModalForm(true, FormMode.UPDATE, host)
}

function toggleModalDelete(host: IHost | null = null) {
	if (!host) return

	void confirm({
		title: 'Delete Host',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this host?\nHost: ${host.name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const clusterUrl = host.cluster_url
			const targetKey = getHostKey(host)
			const res = await hostsStore.deleteHost(
				host.host_id ?? '',
				clusterUrl ? [clusterUrl] : undefined
			)
			if (res?.success === false) return
			removeSelectedHostKey(targetKey)
			await refetchHostsAndClampPage()
		}
	})
}

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof HostFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<HostSidebarFilterValue>(() => ({
	monitored_by: hostsStore.filter.monitored_by,
	adm_status: hostsStore.filter.adm_status,
	labels: hostsStore.filter.labels,
	template_ids: hostsStore.filter.template_ids
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(hostsStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

function onSearchTemplates(query: string, selectedIds?: string[]) {
	hostsStore.fetchFilterTemplates(getClusterUrls(), query, selectedIds)
}

let lastFetchedName = hostsStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (hostsStore.filter.name ?? '').trim()
	clearSelection()
	hostsStore.pagination.currentPage = 1
	hostsStore.filter.offset = 0
	syncUrl()
	hostsStore.fetchHosts(getClusterUrls())
}

function applySidebarFilters(next: HostSidebarFilterValue) {
	hostsStore.filter.monitored_by = next.monitored_by
	hostsStore.filter.adm_status = next.adm_status
	hostsStore.filter.labels = next.labels
	hostsStore.filter.template_ids = next.template_ids?.length ? [...next.template_ids] : undefined
	onFilter()
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0

	hostsStore.filter.monitored_by = undefined
	hostsStore.filter.adm_status = undefined
	hostsStore.filter.labels = undefined
	hostsStore.filter.template_ids = undefined

	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	hostsStore.filter.name = undefined
	lastFetchedName = ''
	hostsStore.filter.monitored_by = undefined
	hostsStore.filter.adm_status = undefined
	hostsStore.filter.labels = undefined
	hostsStore.filter.template_ids = undefined
	filterSidebarRef.value?.resetDraft()
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof hostUrlSync.readFromRoute>) {
	hostsStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	hostsStore.filter.monitored_by = parsed.filters.monitored_by
	hostsStore.filter.adm_status = parsed.filters.adm_status
	hostsStore.filter.labels = parsed.filters.labels
	hostsStore.filter.template_ids = parsed.filters.template_ids
	hostsStore.pagination.currentPage = parsed.page
	hostsStore.pagination.rows = parsed.limit
	hostsStore.filter.limit = parsed.limit
	hostsStore.filter.offset = (parsed.page - 1) * parsed.limit
	hostsStore.filter.order_by = parsed.order_by as 'name' | undefined
	hostsStore.filter.order_dir = parsed.order_dir
}

hostUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	const urls = getClusterUrls()
	hostsStore.fetchHosts(urls)
	if (parsed.filters.template_ids?.length) {
		hostsStore.fetchFilterTemplates(urls, undefined, parsed.filters.template_ids)
	}
})

onMounted(() => {
	const parsed = hostUrlSync.readFromRoute()
	applyRouteState(parsed)
	const urls = getClusterUrls()
	hostsStore.fetchHosts(urls)
	hostsStore.fetchNodes(urls)
	hostsStore.fetchFilterTemplates(urls, undefined, parsed.filters.template_ids)
})

watchDebounced(
	() => hostsStore.filter.name,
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

hostsStore.$onAction((context) => {
	if (context.name === 'fetchHosts') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})

async function onOpenBulkTemplates() {
	if (effectiveSelectedCount.value === 0 || bulkActionLoading.value) return
	if (!selectAllPages.value) {
		bulkTemplatesTargetHosts.value = [...selectedHosts.value]
		showBulkTemplatesModal.value = true
		return
	}

	bulkActionLoading.value = true
	try {
		const targetHosts = await resolveTargetHosts()
		if (targetHosts.length === 0) {
			clearSelection()
			toast.warning('No matching hosts found')
			return
		}
		bulkTemplatesTargetHosts.value = targetHosts
		showBulkTemplatesModal.value = true
	} catch (error: any) {
		toast.error(error?.message || 'Failed to load selected hosts')
	} finally {
		bulkActionLoading.value = false
	}
}

async function onBulkTemplatesSuccess() {
	showBulkTemplatesModal.value = false
	bulkTemplatesTargetHosts.value = []
	clearSelection()
	await refetchHostsAndClampPage()
}

async function onBulkTemplatesPartialRefresh(failedHosts?: IHost[]) {
	if (failedHosts && failedHosts.length > 0) {
		bulkTemplatesTargetHosts.value = failedHosts
		narrowSelectedHosts(failedHosts)
	}
	await refetchHostsAndClampPage()
}
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div data-testid="host-filter-toolbar" class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="hostsStore.filter.name"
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
			:total-count="hostsStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="host"
			plural-label="hosts"
			test-id="host-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		>
			<template #extra-actions>
				<UiButton
					variant="outline"
					size="sm"
					type="button"
					:disabled="bulkActionLoading"
					class="h-8 bg-white/80 border-sky-500 text-sky-600 hover:bg-sky-100/60 hover:text-sky-700 dark:bg-sky-950/40 dark:border-sky-500 dark:text-sky-300 dark:hover:bg-sky-900/50"
					@click="onOpenBulkTemplates"
				>
					Link template
				</UiButton>
			</template>
		</AppBulkActionBar>

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<HostFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:nodes="hostsStore.selection.nodes"
				:templates="hostsStore.selection.filterTemplates"
				:loading-nodes="hostsStore.loading.nodes"
				:loading-templates="hostsStore.loading.filterTemplates"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
				@search-templates="onSearchTemplates"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					v-bind="{
						columns: headerTable,
						data: hostsStore.hosts,
						loading: hostsStore.loading.table,
						hasError: Boolean(hostsStore.tableError),
						pagination: hostsStore.pagination
					}"
					:selected="selectedHosts"
					:selection-key="getHostKey"
					use-selection
					row-clickable
					@row-click="toggleModalDetail"
					:sort-key="hostsStore.filter.order_by ?? null"
					:sort-order="hostsStore.filter.order_dir ?? null"
					@update:selected="onUpdateSelected"
					@update:sort="onSort"
					@update:page="onChangePage"
				>
					<template #col.name="prop">
						<div class="font-semibold text-foreground">{{ prop.data.name }}</div>
						<span class="text-xs text-muted-foreground">{{
							prop.data.cluster_name
						}}</span>
					</template>

					<template #col.adm_status="prop">
						<div class="flex flex-row flex-wrap gap-2 items-center">
							<div
								class="w-2 h-2 rounded-full"
								:class="
									prop.data.adm_status === 1 ? 'bg-emerald-500' : 'bg-rose-500'
								"
							></div>
							<div class="text-sm font-medium">
								{{ prop.data.adm_status === 1 ? 'Active' : 'Inactive' }}
							</div>
						</div>
					</template>

					<template #col.labels="prop">
						<AppTableLabels :labels="prop.data.labels" />
					</template>

					<template #col.templates="prop">
						<div
							class="flex flex-row flex-wrap gap-1"
							v-if="prop.data.templates?.length"
						>
							<UiBadge
								v-for="template in prop.data.templates"
								:key="template.template_id"
								variant="secondary"
								class="text-xs font-normal"
							>
								{{ template.name || template.template_id }}
							</UiBadge>
						</div>
						<span v-else class="text-muted-foreground">-</span>
					</template>

					<template #col.monitored_by_node_name="prop">
						<div
							v-if="prop.data.monitored_by_node_name || prop.data.monitored_by"
							class="flex items-center gap-1.5"
						>
							<span>{{
								prop.data.monitored_by_node_name || prop.data.monitored_by
							}}</span>
							<UiBadge
								v-if="prop.data.sticky_monitored_by"
								variant="secondary"
								class="text-[11px] px-1.5 py-0 gap-1 font-normal"
								title="Sticky node assignment"
							>
								<UiIcon
									name="pin"
									size="12px"
									class="text-sky-600 dark:text-sky-400"
								/>
								<span>Sticky</span>
							</UiBadge>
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
										@click="
											hostsStore.toggleHostModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Host</span>
									</UiDropdownMenuItem>

									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											hostsStore.toggleHostModalForm(
												true,
												FormMode.CLONE,
												prop.data
											)
										"
									>
										<UiIcon name="content-copy" size="16px" />
										<span>Clone Host</span>
									</UiDropdownMenuItem>

									<UiDropdownMenuSeparator />

									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Host</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalHostForm v-if="hostsStore.hostModalShow" />

	<ModalDetail
		:show-modal="showModalDetail"
		:host="hostsStore.currentHost"
		show-edit
		@dismiss="showModalDetail = false"
		@edit="onEditFromDetail"
	/>

	<ModalBulkTemplates
		:show-modal="showBulkTemplatesModal"
		:hosts="bulkTemplatesTargetHosts"
		@dismiss="showBulkTemplatesModal = false"
		@success="onBulkTemplatesSuccess"
		@refresh="onBulkTemplatesPartialRefresh"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Host Status"
		singular-label="host"
		plural-label="hosts"
		radio-name="bulk_host_status"
		:options="hostBulkStatusOptions"
		@dismiss="showBulkStatusModal = false"
		@confirm="onConfirmBulkStatus"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
