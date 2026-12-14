<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import { useSinksStore } from '@/stores/sinks.store'

import appHelper from '@/app/helpers/app.helper'
import { countActiveSidebarFilters } from '@/app/helpers/filter.helper'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ModalDetail from '@/components/configuration/sinks/ModalDetail.vue'
import ModalSinkForm from '@/components/configuration/sinks/ModalForm.vue'
import SinkFilterSidebar, {
	type SinkSidebarFilterValue
} from '@/components/configuration/sinks/FilterSidebar.vue'

import { useConfirm } from '@/composables/useConfirm'
import { useFilterSidebar } from '@/composables/useFilterSidebar'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { FormMode } from '@@/shared/types/app.type'
import { SinkConfigType, type ISink } from '@@/shared/types/sink.type'
import { watchDebounced } from '@vueuse/core'

const route = useRoute()
const sinksStore = useSinksStore()
const { confirm } = useConfirm()

const sinkUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' },
		adm_status: { type: 'number', allowed: [0, 1] },
		types: { type: 'string[]', allowed: Object.values(SinkConfigType) },
		labels: { type: 'json-object' }
	},
	{
		allowedSortKeys: ['name', 'adm_status']
	}
)

function syncUrl() {
	sinkUrlSync.syncToRoute({
		filters: {
			name: sinksStore.filter.name,
			adm_status: sinksStore.filter.adm_status,
			types: sinksStore.filter.types,
			labels: sinksStore.filter.labels
		},
		page: sinksStore.pagination.currentPage,
		limit: sinksStore.pagination.rows,
		order_by: sinksStore.filter.order_by,
		order_dir: sinksStore.filter.order_dir
	})
}

const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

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
		key: 'type',
		title: 'Type'
	},
	{
		key: 'batch_size',
		title: 'Batch Size'
	},
	{
		key: 'batch_timeout',
		title: 'Batch Timeout'
	},
	{
		key: 'channel_compression',
		title: 'Channel Compression'
	},
	{
		key: 'channel_type',
		title: 'Channel Type'
	}
]

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	sinksStore.pagination.currentPage = payload.page
	sinksStore.pagination.rows = payload.limit
	if (sinksStore.filter.offset !== payload.offset || sinksStore.filter.limit !== payload.limit) {
		sinksStore.filter.limit = payload.limit
		sinksStore.filter.offset = payload.offset
		syncUrl()
		sinksStore.fetchSinks(getClusterUrls())
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	sinksStore.filter.order_by = payload.key ?? undefined
	sinksStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	sinksStore.fetchSinks(getClusterUrls())
}

function toggleModalDelete(sink: ISink | null = null) {
	if (!sink) return

	void confirm({
		title: 'Delete',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: 'Are you sure want to delete this item?',
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const clusterUrl = sink.cluster_url
			await sinksStore.deleteSink(sink.sink_id ?? '', clusterUrl ? [clusterUrl] : undefined)
			sinksStore.fetchSinks(getClusterUrls())
		}
	})
}

function toggleModalDetail(sink: ISink | null = null) {
	sinksStore.currentSink = sink
	showModalDetail.value = !showModalDetail.value
}

const {
	desktopOpen: desktopSidebarOpen,
	mobileOpen: mobileSidebarOpen,
	isOpen: isFilterSidebarOpen,
	toggle: toggleFilterSidebar
} = useFilterSidebar()
const filterSidebarRef = ref<InstanceType<typeof SinkFilterSidebar> | null>(null)

const appliedSidebarFilters = computed<SinkSidebarFilterValue>(() => ({
	adm_status: sinksStore.filter.adm_status,
	types: sinksStore.filter.types,
	labels: sinksStore.filter.labels
}))

const activeSidebarFilterCount = computed(() =>
	countActiveSidebarFilters(appliedSidebarFilters.value)
)

const hasAnyActiveFilter = computed(
	() => Boolean(sinksStore.filter.name?.trim()) || activeSidebarFilterCount.value > 0
)

let lastFetchedName = sinksStore.filter.name ?? ''

function onFilter() {
	lastFetchedName = (sinksStore.filter.name ?? '').trim()
	sinksStore.pagination.currentPage = 1
	sinksStore.filter.offset = 0
	syncUrl()
	sinksStore.fetchSinks(getClusterUrls())
}

function applySidebarFilters(next: SinkSidebarFilterValue) {
	sinksStore.filter.adm_status = next.adm_status
	sinksStore.filter.types = next.types?.length ? [...next.types] : undefined
	sinksStore.filter.labels = next.labels
	onFilter()
}

function resetSidebarFilters() {
	const hadSidebarFilter = activeSidebarFilterCount.value > 0

	sinksStore.filter.adm_status = undefined
	sinksStore.filter.types = undefined
	sinksStore.filter.labels = undefined

	if (hadSidebarFilter) {
		onFilter()
	}
}

function resetAllFilters() {
	sinksStore.filter.name = undefined
	lastFetchedName = ''
	sinksStore.filter.adm_status = undefined
	sinksStore.filter.types = undefined
	sinksStore.filter.labels = undefined
	filterSidebarRef.value?.resetDraft()
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof sinkUrlSync.readFromRoute>) {
	sinksStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	sinksStore.filter.adm_status = parsed.filters.adm_status
	sinksStore.filter.types = parsed.filters.types as SinkConfigType[] | undefined
	sinksStore.filter.labels = parsed.filters.labels
	sinksStore.pagination.currentPage = parsed.page
	sinksStore.pagination.rows = parsed.limit
	sinksStore.filter.limit = parsed.limit
	sinksStore.filter.offset = (parsed.page - 1) * parsed.limit
	sinksStore.filter.order_by = parsed.order_by
	sinksStore.filter.order_dir = parsed.order_dir
}

sinkUrlSync.watchExternalRouteChange((parsed) => {
	applyRouteState(parsed)
	filterSidebarRef.value?.syncFromApplied()
	sinksStore.fetchSinks(getClusterUrls())
})

onMounted(() => {
	applyRouteState(sinkUrlSync.readFromRoute())
	sinksStore.fetchSinks(getClusterUrls())
})

watchDebounced(
	() => sinksStore.filter.name,
	async (newName) => {
		const normalized = (newName ?? '').trim()
		if (normalized === lastFetchedName) return
		lastFetchedName = normalized
		sinksStore.pagination.currentPage = 1
		sinksStore.filter.offset = 0
		syncUrl()
		sinksStore.fetchSinks(getClusterUrls())
	},
	{
		debounce: 500
	}
)
</script>

<template>
	<div class="w-full flex flex-col gap-4 flex-1 lg:min-h-0">
		<div data-testid="sink-filter-toolbar" class="shrink-0 flex items-center gap-3 w-full">
			<div class="relative flex-1 sm:max-w-[320px]">
				<UiIcon
					name="magnify"
					size="18px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="sinksStore.filter.name"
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

		<div class="w-full flex flex-row gap-4 items-start lg:items-stretch flex-1 lg:min-h-0">
			<SinkFilterSidebar
				ref="filterSidebarRef"
				v-model:desktop-open="desktopSidebarOpen"
				v-model:mobile-open="mobileSidebarOpen"
				:applied-filters="appliedSidebarFilters"
				:active-count="activeSidebarFilterCount"
				:types="sinksStore.selection.types ?? []"
				@apply="applySidebarFilters"
				@reset="resetSidebarFilters"
			/>

			<div class="flex-1 min-w-0 flex flex-col gap-3 lg:min-h-0 max-h-full">
				<AppTable
					:columns="headerTable"
					:data="sinksStore.sinks"
					:loading="sinksStore.loading.table"
					:has-error="Boolean(sinksStore.error)"
					:pagination="sinksStore.pagination"
					:sort-key="sinksStore.filter.order_by ?? null"
					:sort-order="sinksStore.filter.order_dir ?? null"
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

					<template #col.batch_size="prop">
						{{ prop.data.batch.batch_size }}
					</template>
					<template #col.batch_timeout="prop">
						{{ prop.data.batch.batch_timeout }}
					</template>
					<template #col.channel_compression="prop">
						{{ prop.data.channel.compression }}
					</template>
					<template #col.channel_type="prop">
						{{ prop.data.channel.type }}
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
											sinksStore.toggleSinkModalForm(
												true,
												FormMode.UPDATE,
												prop.data
											)
										"
									>
										<UiIcon name="pencil-outline" size="16px" />
										<span>Edit Sink</span>
									</UiDropdownMenuItem>

									<UiDropdownMenuItem
										class="cursor-pointer gap-2"
										@click="
											sinksStore.toggleSinkModalForm(
												true,
												FormMode.CLONE,
												prop.data
											)
										"
									>
										<UiIcon name="content-copy" size="16px" />
										<span>Clone Sink</span>
									</UiDropdownMenuItem>

									<UiDropdownMenuSeparator />

									<UiDropdownMenuItem
										class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
										@click="toggleModalDelete(prop.data)"
									>
										<UiIcon name="delete-outline" size="16px" />
										<span>Delete Sink</span>
									</UiDropdownMenuItem>
								</UiDropdownMenuContent>
							</UiDropdownMenu>
						</div>
					</template>
				</AppTable>
			</div>
		</div>
	</div>

	<ModalSinkForm v-if="sinksStore.sinkModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:sink="sinksStore.currentSink ?? null"
		@dismiss="toggleModalDetail(null)"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
	white-space: nowrap;
}
</style>
