<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { useTemplateItemsStore } from '@/stores/template-items.store'

import appHelper from '@/app/helpers/app.helper'
import { formatSchedule } from '@/app/helpers/schedule.helper'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppTable from '@/components/app/AppTable.vue'
import ModalDetail from '@/components/configuration/template-items/ModalDetail.vue'
import ModalForm from '@/components/configuration/template-items/ModalForm.vue'
import ModalConfirmationDelete from '@/components/modal/ModalConfirmationDelete.vue'
import { useFilterModel } from '@/composables/useFilterModel'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import { FormMode } from '@@/shared/types/app.type'
import { ItemType, type IItem } from '@@/shared/types/item.type'
import { watchDebounced } from '@vueuse/core'
import { useRoute } from 'vue-router'

const route = useRoute()
const templateItemsStore = useTemplateItemsStore()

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

const showModalDelete = ref<boolean>(false)
const showModalDetail = ref<boolean>(false)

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

async function toggleModalDetail(item: IItem | null = null) {
	if (item?.item_id && !showModalDetail.value) {
		showModalDetail.value = true
		await templateItemsStore.fetchItemById(
			item.item_id,
			item.cluster_url ? [item.cluster_url] : undefined
		)
	} else {
		showModalDetail.value = false
		setTimeout(() => {
			templateItemsStore.currentItem = null
		}, 300)
	}
}

function toggleModalDelete(item: IItem | null = null) {
	templateItemsStore.currentItem = item
	showModalDelete.value = !showModalDelete.value
}

async function onDelete() {
	const urls = appHelper.getClusterUrls(route.query.cluster as string)
	await templateItemsStore.deleteItem(templateItemsStore.currentItem?.item_id ?? '', urls)
	showModalDelete.value = false
	fetchItems()
}

async function fetchItems() {
	templateItemsStore.fetchItems(appHelper.getClusterUrls(route.query.cluster as string))
}

let lastFetchedName = templateItemsStore.filter.name ?? ''

const hasActiveFilter = computed(
	() =>
		Boolean(templateItemsStore.filter.name?.trim()) ||
		templateItemsStore.filter.adm_status !== undefined ||
		(templateItemsStore.filter.types?.length ?? 0) > 0 ||
		Boolean(templateItemsStore.filter.labels?.trim())
)

function onFilter() {
	lastFetchedName = (templateItemsStore.filter.name ?? '').trim()
	templateItemsStore.pagination.currentPage = 1
	templateItemsStore.filter.offset = 0
	syncUrl()
	fetchItems()
}

const { statusModel, optionalStringModel, arrayModel } = useFilterModel(
	templateItemsStore.filter,
	onFilter
)
const selectedStatus = statusModel()
const selectedTypes = arrayModel<ItemType>('types')
const selectedLabels = optionalStringModel('labels')

function resetFilter() {
	templateItemsStore.filter.name = undefined
	lastFetchedName = ''
	templateItemsStore.filter.adm_status = undefined
	templateItemsStore.filter.types = undefined
	templateItemsStore.filter.labels = undefined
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
	applyRouteState(parsed)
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
		templateItemsStore.pagination.currentPage = 1
		templateItemsStore.filter.offset = 0
		syncUrl()
		fetchItems()
	},
	{
		debounce: 500
	}
)
</script>

<template>
	<div class="w-full flex flex-col gap-4 lg:min-h-0">
		<div
			class="shrink-0 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 w-full"
		>
			<div class="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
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

			<div class="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
				<AppInputAutocomplete
					v-model="selectedStatus"
					placeholder="All Status"
					:options="ADM_STATUS_OPTIONS"
					clearable
				/>
			</div>

			<div class="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
				<AppInputAutocomplete
					v-model="selectedTypes"
					placeholder="All Types"
					:options="templateItemsStore.selection.types"
					:max-visible-tags="1"
					multiple
					clearable
				/>
			</div>

			<div class="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
				<AppFilterLabels v-model="selectedLabels" placeholder="All Labels" clearable />
			</div>

			<UiButton
				v-if="hasActiveFilter"
				variant="ghost"
				size="sm"
				class="h-9 px-3 shrink-0 text-muted-foreground hover:text-foreground self-start sm:self-auto"
				@click="resetFilter"
			>
				<UiIcon name="close" size="16px" />
				<span>Reset</span>
			</UiButton>
		</div>

		<AppTable
			v-bind="{
				columns: headerTable,
				data: templateItemsStore.items,
				loading: templateItemsStore.loading.table,
				hasError: Boolean(templateItemsStore.error),
				pagination: templateItemsStore.pagination
			}"
			:sort-key="templateItemsStore.filter.order_by === 'name' ? 'resolved_name' : null"
			:sort-order="templateItemsStore.filter.order_dir ?? null"
			@update:page="onChangePage"
			@update:sort="onSort"
		>
			<template #col.resolved_name="prop">
				<div class="whitespace-nowrap font-medium text-foreground">
					{{ prop.data.resolved_name || prop.data.name || '-' }}
				</div>
				<span class="text-xs text-muted-foreground">{{ prop.data.cluster_name }}</span>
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
						{{ Number(prop.data.resolved_adm_status) === 1 ? 'Active' : 'Inactive' }}
					</div>
				</div>
			</template>

			<template #col.resolved_outputs="prop">
				<span>{{
					prop.data.resolved_outputs ? prop.data.resolved_outputs?.length || 0 : '-'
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

	<ModalForm v-if="templateItemsStore.itemsModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:item="templateItemsStore.currentItem ?? null"
		@dismiss="toggleModalDetail(null)"
	/>

	<ModalConfirmationDelete
		:show-modal="showModalDelete"
		:message="`Are you sure you want to delete this item?\nItem: ${templateItemsStore.currentItem?.name || templateItemsStore.currentItem?.resolved_name}\nThis action cannot be undone.`"
		@dismiss="showModalDelete = false"
		@confirm="onDelete"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
	white-space: nowrap;
}
</style>
