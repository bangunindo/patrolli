<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import appHelper from '@/app/helpers/app.helper'
import { useFilterModel } from '@/composables/useFilterModel'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import { FormMode } from '@@/shared/types/app.type'
import { EndpointType, type IEndpoint } from '@@/shared/types/endpoint.type'
import { watchDebounced } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppTable from '@/components/app/AppTable.vue'
import ModalDetail from '@/components/configuration/endpoint/ModalDetail.vue'
import ModalEndpointForm from '@/components/configuration/endpoint/ModalForm.vue'
import ModalConfirmationDelete from '@/components/modal/ModalConfirmationDelete.vue'

const route = useRoute()
const endpointsStore = useEndpointsStore()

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

const showModalDelete = ref<boolean>(false)
const showModalDetail = ref<boolean>(false)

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
	showModalDetail.value = !showModalDetail.value
}

function toggleModalDelete(host: IEndpoint | null = null) {
	endpointsStore.currentEndpoint = host
	showModalDelete.value = !showModalDelete.value
}

async function onDelete() {
	const clusterUrl = endpointsStore.currentEndpoint?.cluster_url
	await endpointsStore.deleteEndpoint(
		endpointsStore.currentEndpoint?.endpoint_id ?? '',
		clusterUrl ? [clusterUrl] : undefined
	)
	showModalDelete.value = false
	endpointsStore.fetchEndpoints(getClusterUrls())
}

let lastFetchedName = endpointsStore.filter.name ?? ''

const hasActiveFilter = computed(
	() =>
		Boolean(endpointsStore.filter.name?.trim()) ||
		endpointsStore.filter.adm_status !== undefined ||
		(endpointsStore.filter.types?.length ?? 0) > 0 ||
		(endpointsStore.filter.host_ids?.length ?? 0) > 0
)

function onFilter() {
	lastFetchedName = (endpointsStore.filter.name ?? '').trim()
	endpointsStore.pagination.currentPage = 1
	endpointsStore.filter.offset = 0
	syncUrl()
	endpointsStore.fetchEndpoints(getClusterUrls())
}

const { statusModel, arrayModel } = useFilterModel(endpointsStore.filter, onFilter)
const selectedStatus = statusModel()
const selectedTypes = arrayModel<EndpointType>('types')
const selectedHostIds = arrayModel('host_ids')

function onSearchHosts(query: string) {
	endpointsStore.fetchHosts(getClusterUrls(), query, endpointsStore.filter.host_ids)
}

function resetFilter() {
	endpointsStore.filter.name = undefined
	lastFetchedName = ''
	endpointsStore.filter.adm_status = undefined
	endpointsStore.filter.types = undefined
	endpointsStore.filter.host_ids = undefined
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
	applyRouteState(parsed)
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
		endpointsStore.pagination.currentPage = 1
		endpointsStore.filter.offset = 0
		syncUrl()
		endpointsStore.fetchEndpoints(getClusterUrls())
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
					v-model="endpointsStore.filter.name"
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
					:options="endpointsStore.selection.types"
					:max-visible-tags="1"
					multiple
					clearable
				/>
			</div>

			<div class="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
				<AppInputAutocomplete
					v-model="selectedHostIds"
					placeholder="All Hosts"
					:options="endpointsStore.selection.hosts"
					sub-label-key="cluster_name"
					:max-visible-tags="1"
					multiple
					remote
					:loading="endpointsStore.loading.hosts"
					clearable
					@search="onSearchHosts"
				/>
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
				data: endpoints,
				loading: endpointsStore.loading.table,
				hasError: Boolean(endpointsStore.error),
				pagination: endpointsStore.pagination
			}"
			:sort-key="endpointsStore.filter.order_by ?? null"
			:sort-order="endpointsStore.filter.order_dir ?? null"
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
						:class="prop.data.adm_status === 1 ? 'bg-emerald-500' : 'bg-rose-500'"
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

	<ModalEndpointForm v-if="endpointModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:endpoint="endpointsStore.currentEndpoint ?? null"
		@dismiss="toggleModalDetail(null)"
	/>

	<ModalConfirmationDelete
		title="Delete Endpoint"
		:show-modal="showModalDelete"
		:message="`Are you sure you want to delete this endpoint?\n\nEndpoint: ${endpointsStore.currentEndpoint?.name}\n\nThis action cannot be undone.`"
		@dismiss="showModalDelete = false"
		@confirm="onDelete"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
