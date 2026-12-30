<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { formatUtcDate } from '@/app/helpers/date.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ModalDetail from '@/components/configuration/lookup-table/ModalDetail.vue'
import ModalLookupTableForm from '@/components/configuration/lookup-table/ModalForm.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { FormMode } from '@@/shared/types/app.type'
import type { ILookupTable } from '@@/shared/types/lookup-table.type'
import { watchDebounced } from '@vueuse/core'

const route = useRoute()
const lookupTableStore = useLookupTableStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Lookup Table')

// Core always orders lookup tables by name
const lookupTableUrlSync = useUrlFilterSync({ name: { type: 'string' } }, { enableSort: false })

function syncUrl() {
	lookupTableUrlSync.syncToRoute({
		filters: {
			name: lookupTableStore.filter.name
		},
		page: lookupTableStore.pagination.currentPage,
		limit: lookupTableStore.pagination.rows
	})
}

const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const fetchTable = () => lookupTableStore.fetchLookupTables(getClusterUrls())

const headerTable = [
	{
		key: 'name',
		title: 'Name'
	},
	{
		key: 'adm_status',
		title: 'Status'
	},
	{
		key: 'source',
		title: 'Source'
	},
	{
		key: 'key',
		title: 'Key'
	},
	{
		key: 'labels',
		title: 'Labels'
	},
	{
		key: 'last_updated',
		title: 'Last Updated'
	}
]

function formatKey(key: ILookupTable['key']): string {
	if (key.type === 'hash') return key.key_columns.join(', ')
	const partitions = key.partition_columns ?? []
	return partitions.length > 0
		? `${key.prefix_column} (by ${partitions.join(', ')})`
		: key.prefix_column
}

const getLookupTableKey = (lookupTable: ILookupTable) =>
	makeClusterCompositeKey(lookupTable.lookup_table_id, lookupTable.cluster_url)

const {
	selectedItems: selectedLookupTables,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedLookupTableKey,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<ILookupTable>({
	items: () => lookupTableStore.lookupTables,
	totalRecords: () => lookupTableStore.pagination.totalRecords,
	getKey: getLookupTableKey,
	fetchAllMatching: () => lookupTableStore.fetchAllMatchingLookupTables(getClusterUrls()),
	singularLabel: 'lookup table',
	pluralLabel: 'lookup tables',
	updateStatus: (targets, status, onProgress) =>
		lookupTableStore.bulkUpdateLookupTableStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) =>
		lookupTableStore.bulkDeleteLookupTables(targets, onProgress),
	paginationClamp: {
		fetchPage: fetchTable,
		hasError: () => Boolean(lookupTableStore.tableError),
		pagination: lookupTableStore.pagination,
		setOffset: (offset) => {
			lookupTableStore.filter.offset = offset
		},
		syncUrl
	}
})

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	lookupTableStore.pagination.currentPage = payload.page
	lookupTableStore.pagination.rows = payload.limit
	if (
		lookupTableStore.filter.offset !== payload.offset ||
		lookupTableStore.filter.limit !== payload.limit
	) {
		lookupTableStore.filter.limit = payload.limit
		lookupTableStore.filter.offset = payload.offset
		syncUrl()
		fetchTable()
	}
}

const showModalDetail = ref<boolean>(false)

function toggleModalDetail(lookupTable: ILookupTable | null = null) {
	lookupTableStore.currentLookupTable = lookupTable
	showModalDetail.value = Boolean(lookupTable)
}

async function onEditFromDetail(lookupTable: ILookupTable) {
	if (!(await confirmEdit(lookupTable.name))) return
	showModalDetail.value = false
	lookupTableStore.toggleLookupTableModalForm(true, FormMode.UPDATE, lookupTable)
}

function confirmDelete(lookupTable: ILookupTable) {
	void confirm({
		title: 'Delete Lookup Table',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this lookup table?\nLookup table: ${lookupTable.name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		// A failed delete throws, which keeps the dialog open
		onConfirm: async () => {
			const clusterUrl = lookupTable.cluster_url
			await lookupTableStore.deleteLookupTable(
				lookupTable.lookup_table_id,
				clusterUrl ? [clusterUrl] : undefined
			)
			removeSelectedLookupTableKey(getLookupTableKey(lookupTable))
			await refetchAndClampPage()
		}
	})
}

let lastFetchedName = lookupTableStore.filter.name ?? ''

const hasActiveFilter = computed(() => Boolean(lookupTableStore.filter.name?.trim()))

function onFilter() {
	lastFetchedName = (lookupTableStore.filter.name ?? '').trim()
	clearSelection()
	lookupTableStore.pagination.currentPage = 1
	lookupTableStore.filter.offset = 0
	syncUrl()
	fetchTable()
}

function resetFilter() {
	lookupTableStore.filter.name = undefined
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof lookupTableUrlSync.readFromRoute>) {
	lookupTableStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	lookupTableStore.pagination.currentPage = parsed.page
	lookupTableStore.pagination.rows = parsed.limit
	lookupTableStore.filter.limit = parsed.limit
	lookupTableStore.filter.offset = (parsed.page - 1) * parsed.limit
}

lookupTableUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	fetchTable()
})

onMounted(() => {
	applyRouteState(lookupTableUrlSync.readFromRoute())
	fetchTable()
})

watchDebounced(
	() => lookupTableStore.filter.name,
	(newName) => {
		if ((newName ?? '').trim() === lastFetchedName) return
		onFilter()
	},
	{
		debounce: 500
	}
)

lookupTableStore.$onAction((context) => {
	if (context.name === 'fetchLookupTables') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
</script>

<template>
	<div class="w-full flex flex-col gap-4 lg:min-h-0">
		<div class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="lookupTableStore.filter.name"
					placeholder="Search by name..."
					class="pl-9 h-9 border-[#D8D9DB] dark:border-border rounded-md shadow-xs text-sm"
				/>
			</div>

			<UiButton
				v-if="hasActiveFilter"
				variant="ghost"
				size="sm"
				class="h-9 px-3 shrink-0 text-muted-foreground hover:text-foreground"
				@click="resetFilter"
			>
				<UiIcon name="close" size="16px" />
				<span>Reset</span>
			</UiButton>
		</div>

		<AppBulkActionBar
			v-if="effectiveSelectedCount > 0"
			:selected-count="effectiveSelectedCount"
			:total-count="lookupTableStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="lookup table"
			plural-label="lookup tables"
			test-id="lookup-table-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<AppTable
			:columns="headerTable"
			:data="lookupTableStore.lookupTables"
			:loading="lookupTableStore.loading.table"
			:has-error="Boolean(lookupTableStore.tableError)"
			:pagination="lookupTableStore.pagination"
			:selected="selectedLookupTables"
			:selection-key="getLookupTableKey"
			use-selection
			row-clickable
			@row-click="toggleModalDetail"
			@update:selected="onUpdateSelected"
			@update:page="onChangePage"
		>
			<template #col.name="prop">
				<div class="font-semibold">{{ prop.data.name }}</div>
				<span class="text-xs text-muted-foreground">{{ prop.data.cluster_name }}</span>
			</template>

			<template #col.adm_status="prop">
				<div class="flex flex-row gap-2 items-center">
					<div
						class="w-2.5 h-2.5 rounded-full"
						:class="
							Number(prop.data.adm_status) === 1 ? 'bg-emerald-500' : 'bg-rose-500'
						"
					></div>
					<div class="text-sm">
						{{ Number(prop.data.adm_status) === 1 ? 'Active' : 'Inactive' }}
					</div>
				</div>
			</template>

			<template #col.source="prop">
				<UiBadge variant="secondary" class="font-normal text-xs uppercase tracking-wide">
					{{ prop.data.source.type }}
				</UiBadge>
			</template>

			<template #col.key="prop">
				<div class="text-sm">{{ formatKey(prop.data.key) }}</div>
				<span class="text-xs text-muted-foreground">{{ prop.data.key.type }}</span>
			</template>

			<template #col.labels="prop">
				<AppTableLabels :labels="prop.data.labels" />
			</template>

			<template #col.last_updated="prop">
				<span class="text-sm text-muted-foreground">
					{{ formatUtcDate(prop.data.last_updated) }}
				</span>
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
									lookupTableStore.toggleLookupTableModalForm(
										true,
										FormMode.UPDATE,
										prop.data
									)
								"
							>
								<UiIcon name="pencil-outline" size="16px" />
								<span>Edit Lookup Table</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer gap-2"
								@click="
									lookupTableStore.toggleLookupTableModalForm(
										true,
										FormMode.CLONE,
										prop.data
									)
								"
							>
								<UiIcon name="content-copy" size="16px" />
								<span>Clone Lookup Table</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuSeparator />
							<UiDropdownMenuItem
								class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
								@click="confirmDelete(prop.data)"
							>
								<UiIcon name="delete-outline" size="16px" />
								<span>Delete Lookup Table</span>
							</UiDropdownMenuItem>
						</UiDropdownMenuContent>
					</UiDropdownMenu>
				</div>
			</template>
		</AppTable>
	</div>

	<ModalLookupTableForm v-if="lookupTableStore.lookupTableModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:lookup-table="lookupTableStore.currentLookupTable"
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
	/>

	<AppModalBulkStatus
		:show-modal="showBulkStatusModal"
		:selected-count="effectiveSelectedCount"
		:loading="bulkActionLoading"
		:progress-text="bulkStatusProgressText"
		title="Update Lookup Table Status"
		singular-label="lookup table"
		plural-label="lookup tables"
		radio-name="bulk_lookup_table_status"
		@dismiss="showBulkStatusModal = false"
		@confirm="onConfirmBulkStatus"
	/>
</template>
