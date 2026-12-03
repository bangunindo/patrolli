<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import { storeToRefs } from 'pinia'

import appHelper from '@/app/helpers/app.helper'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ModalListenerForm from '@/components/configuration/listener/ModalForm.vue'

import ModalDetail from '@/components/configuration/listener/ModalDetail.vue'
import ModalConfirmationDelete from '@/components/modal/ModalConfirmationDelete.vue'
import { useFilterModel } from '@/composables/useFilterModel'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useListenerStore } from '@/stores/listeners.store'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import { FormMode } from '@@/shared/types/app.type'
import { ListenerType, type IListener } from '@@/shared/types/listener.type'
import { watchDebounced } from '@vueuse/core'

const route = useRoute()
const listenersStore = useListenerStore()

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

const showModalDelete = ref<boolean>(false)
const showModalDetail = ref<boolean>(false)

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
	showModalDetail.value = !showModalDetail.value
}

function toggleModalDelete(listener: IListener | null = null) {
	listenersStore.currentListener = listener
	showModalDelete.value = !showModalDelete.value
}

async function onDelete() {
	const clusterUrl = listenersStore.currentListener?.cluster_url
	await listenersStore.deleteListener(
		listenersStore.currentListener?.listener_id ?? '',
		clusterUrl ? [clusterUrl] : undefined
	)
	showModalDelete.value = false
	listenersStore.fetchListeners(getClusterUrls())
}

let lastFetchedName = listenersStore.filter.name ?? ''

const hasActiveFilter = computed(
	() =>
		Boolean(listenersStore.filter.name?.trim()) ||
		listenersStore.filter.adm_status !== undefined ||
		(listenersStore.filter.types?.length ?? 0) > 0 ||
		Boolean(listenersStore.filter.labels?.trim())
)

function onFilter() {
	lastFetchedName = (listenersStore.filter.name ?? '').trim()
	listenersStore.pagination.currentPage = 1
	listenersStore.filter.offset = 0
	syncUrl()
	listenersStore.fetchListeners(getClusterUrls())
}

const { statusModel, optionalStringModel, arrayModel } = useFilterModel(
	listenersStore.filter,
	onFilter
)
const selectedStatus = statusModel()
const selectedTypes = arrayModel<ListenerType>('types')
const selectedLabels = optionalStringModel('labels')

function resetFilter() {
	listenersStore.filter.name = undefined
	lastFetchedName = ''
	listenersStore.filter.adm_status = undefined
	listenersStore.filter.types = undefined
	listenersStore.filter.labels = undefined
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
	applyRouteState(parsed)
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
		listenersStore.pagination.currentPage = 1
		listenersStore.filter.offset = 0
		syncUrl()
		listenersStore.fetchListeners(getClusterUrls())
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
					v-model="listenersStore.filter.name"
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
					:options="listenersStore.selection.types"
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
			:columns="headerTable"
			:data="listenersStore.listeners"
			:loading="listenersStore.loading.table"
			:has-error="Boolean(listenersStore.error)"
			:pagination="listenersStore.pagination"
			:sort-key="listenersStore.filter.order_by ?? null"
			:sort-order="listenersStore.filter.order_dir ?? null"
			@update:page="onChangePage"
			@update:sort="onSort"
		>
			<template #col.name="prop">
				<div class="font-semibold">{{ prop.data.name }}</div>
				<span class="text-xs text-muted-foreground">{{ prop.data.cluster_name }}</span>
			</template>

			<template #col.adm_status="prop">
				<div class="flex flex-row flex-wrap gap-2 items-center">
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

	<ModalListenerForm v-if="listenerModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:listener="listenersStore.currentListener ?? null"
		@dismiss="toggleModalDetail(null)"
	/>

	<ModalConfirmationDelete
		title="Delete Listener"
		:show-modal="showModalDelete"
		:message="`Are you sure you want to delete this listener?\n\nListener: ${listenersStore.currentListener?.name}\n\nThis action cannot be undone.`"
		@dismiss="showModalDelete = false"
		@confirm="onDelete"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
