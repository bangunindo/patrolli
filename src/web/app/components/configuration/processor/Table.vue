<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { formatUtcDate } from '@/app/helpers/date.helper'
import AppTable from '@/components/app/AppTable.vue'
import ModalDetail from '@/components/configuration/processor/ModalDetail.vue'
import ModalProcessorForm from '@/components/configuration/processor/ModalForm.vue'

import ModalConfirmationDelete from '@/components/modal/ModalConfirmationDelete.vue'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'

import { useProcessorStore } from '@/stores/processors.store'
import { FormMode } from '@@/shared/types/app.type'
import type { IProcessor } from '@@/shared/types/processor.type'
import { watchDebounced } from '@vueuse/core'

const processorStore = useProcessorStore()

const processorUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' }
	},
	{
		allowedSortKeys: ['name', 'adm_status']
	}
)

function syncUrl() {
	processorUrlSync.syncToRoute({
		filters: {
			name: processorStore.filter.name
		},
		page: processorStore.pagination.currentPage,
		limit: processorStore.pagination.rows,
		order_by: processorStore.filter.order_by,
		order_dir: processorStore.filter.order_dir
	})
}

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
		key: 'module',
		title: 'Module'
	},
	{
		key: 'last_updated',
		title: 'Last Update'
	}
]

function onChangePage(payload: { limit: number; offset: number; page: number }) {
	processorStore.pagination.currentPage = payload.page
	processorStore.pagination.rows = payload.limit
	if (
		processorStore.filter.offset !== payload.offset ||
		processorStore.filter.limit !== payload.limit
	) {
		processorStore.filter.limit = payload.limit
		processorStore.filter.offset = payload.offset
		syncUrl()
		processorStore.fetchProcessors()
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	processorStore.filter.order_by = payload.key ?? undefined
	processorStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	processorStore.fetchProcessors()
}

function toggleModalDelete(processor: IProcessor | null = null) {
	processorStore.currentProcessor = processor
	showModalDelete.value = !showModalDelete.value
}

function toggleModalDetail(processor: IProcessor | null = null) {
	processorStore.currentProcessor = processor
	showModalDetail.value = !showModalDetail.value
}

async function onDelete() {
	const clusterUrl = processorStore.currentProcessor?.cluster_url
	await processorStore.deleteProcessor(
		processorStore.currentProcessor?.processor_id ??
			(processorStore.currentProcessor as any)?.pipeline_id ??
			'',
		clusterUrl ? [clusterUrl] : undefined
	)
	showModalDelete.value = false
	processorStore.fetchProcessors()
}

let lastFetchedName = processorStore.filter.name ?? ''

function applyRouteState(parsed: ReturnType<typeof processorUrlSync.readFromRoute>) {
	processorStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	processorStore.pagination.currentPage = parsed.page
	processorStore.pagination.rows = parsed.limit
	processorStore.filter.limit = parsed.limit
	processorStore.filter.offset = (parsed.page - 1) * parsed.limit
	processorStore.filter.order_by = parsed.order_by
	processorStore.filter.order_dir = parsed.order_dir
}

processorUrlSync.watchExternalRouteChange((parsed) => {
	applyRouteState(parsed)
	processorStore.fetchProcessors()
})

onMounted(() => {
	applyRouteState(processorUrlSync.readFromRoute())
	processorStore.fetchProcessors()
})

const hasActiveFilter = computed(() => Boolean(processorStore.filter.name?.trim()))

function resetFilter() {
	processorStore.filter.name = undefined
	lastFetchedName = ''
	processorStore.pagination.currentPage = 1
	processorStore.filter.offset = 0
	syncUrl()
	processorStore.fetchProcessors()
}

watchDebounced(
	() => processorStore.filter.name,
	async (newName) => {
		const normalized = (newName ?? '').trim()
		if (normalized === lastFetchedName) return
		lastFetchedName = normalized
		processorStore.pagination.currentPage = 1
		processorStore.filter.offset = 0
		syncUrl()
		processorStore.fetchProcessors()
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
					v-model="processorStore.filter.name"
					placeholder="Search by name..."
					class="pl-9 h-9 border-[#D8D9DB] dark:border-border rounded-md shadow-xs text-sm"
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
			:columns="headerTable"
			:data="processorStore.processors"
			:loading="processorStore.loading.table"
			:has-error="Boolean(processorStore.error)"
			:pagination="processorStore.pagination"
			:sort-key="processorStore.filter.order_by ?? null"
			:sort-order="processorStore.filter.order_dir ?? null"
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

			<template #col.module="prop">
				<span class="capitalize text-sm">{{
					prop.data.config?.module ? prop.data.config.module.replace(/_/g, ' ') : '-'
				}}</span>
			</template>

			<template #col.last_updated="prop">
				<span class="text-sm">{{ formatUtcDate(prop.data.last_updated) }}</span>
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
									processorStore.toggleProcessorModalForm(
										true,
										FormMode.UPDATE,
										prop.data
									)
								"
							>
								<UiIcon name="pencil-outline" size="16px" />
								<span>Edit Processor</span>
							</UiDropdownMenuItem>

							<UiDropdownMenuSeparator />

							<UiDropdownMenuItem
								class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
								@click="toggleModalDelete(prop.data)"
							>
								<UiIcon name="delete-outline" size="16px" />
								<span>Delete Processor</span>
							</UiDropdownMenuItem>
						</UiDropdownMenuContent>
					</UiDropdownMenu>
				</div>
			</template>
		</AppTable>
	</div>

	<ModalProcessorForm v-if="processorStore.processorModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:processor="processorStore.currentProcessor ?? null"
		@dismiss="toggleModalDetail(null)"
	/>

	<ModalConfirmationDelete
		:show-modal="showModalDelete"
		@dismiss="showModalDelete = false"
		@confirm="onDelete"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
