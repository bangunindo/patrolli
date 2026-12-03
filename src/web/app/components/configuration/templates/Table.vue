<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'

import { useTemplatesStore } from '@/stores/templates.store'

import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ModalDetail from '@/components/configuration/templates/ModalDetail.vue'
import ModalTemplateForm from '@/components/configuration/templates/ModalForm.vue'
import ModalConfirmationDelete from '@/components/modal/ModalConfirmationDelete.vue'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { FormMode } from '@@/shared/types/app.type'
import type { ITemplate } from '@@/shared/types/template.type'
import { watchDebounced } from '@vueuse/core'

const router = useRouter()

const templatesStore = useTemplatesStore()

const templateUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' }
	},
	{
		allowedSortKeys: ['name']
	}
)

function syncUrl() {
	templateUrlSync.syncToRoute({
		filters: {
			name: templatesStore.filter.name
		},
		page: templatesStore.pagination.currentPage,
		limit: templatesStore.pagination.rows,
		order_by: templatesStore.filter.order_by,
		order_dir: templatesStore.filter.order_dir
	})
}

const { templates } = storeToRefs(templatesStore)

const showModalDelete = ref<boolean>(false)

const headerTable = [
	{
		key: 'name',
		title: 'Name',
		sortable: true
	},
	{
		key: 'item_count',
		title: 'Items'
	},
	{
		key: 'links_to_templates',
		title: 'Links To Template'
	},
	{
		key: 'labels',
		title: 'Labels'
	}
]

function navigateToItems(template: ITemplate) {
	router.push({
		path: `/configuration/template/${template.template_id}/items`,
		query: template.cluster_name ? { cluster: template.cluster_name } : undefined
	})
}

const showModalDetail = ref<boolean>(false)

function onChangePage(payload: { offset: number; limit: number; page: number }) {
	templatesStore.pagination.currentPage = payload.page
	templatesStore.pagination.rows = payload.limit
	if (
		templatesStore.filter.offset !== payload.offset ||
		templatesStore.filter.limit !== payload.limit
	) {
		templatesStore.filter.limit = payload.limit
		templatesStore.filter.offset = payload.offset
		syncUrl()
		templatesStore.fetchTemplates()
	}
}

function onSort(payload: { key?: string | null; order?: 'asc' | 'desc' | null }) {
	templatesStore.filter.order_by = (payload.key as 'name' | undefined) ?? undefined
	templatesStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	templatesStore.fetchTemplates()
}

function toggleModalDetail(template: ITemplate | null = null) {
	templatesStore.currentTemplate = template
	showModalDetail.value = !showModalDetail.value
}

async function openTemplateDetail(templateId: string, clusterUrl?: string) {
	showModalDetail.value = false
	const clusterURLs = clusterUrl ? [clusterUrl] : undefined
	const detail = await templatesStore.fetchTemplatesDetail(templateId, clusterURLs)
	if (detail) {
		templatesStore.currentTemplate = detail
		showModalDetail.value = true
	}
}

function toggleModalDelete(template: ITemplate | null = null) {
	templatesStore.currentTemplate = template
	showModalDelete.value = !showModalDelete.value
}

async function onDelete() {
	const clusterUrl = templatesStore.currentTemplate?.cluster_url
	await templatesStore.deleteTemplate(
		templatesStore.currentTemplate?.template_id ?? '',
		clusterUrl ? [clusterUrl] : undefined
	)
	showModalDelete.value = false
	templatesStore.fetchTemplates()
}

let lastFetchedName = templatesStore.filter.name ?? ''

const hasActiveFilter = computed(() => Boolean(templatesStore.filter.name?.trim()))

function resetFilter() {
	templatesStore.filter.name = undefined
	lastFetchedName = ''
	templatesStore.pagination.currentPage = 1
	templatesStore.filter.offset = 0
	syncUrl()
	templatesStore.fetchTemplates()
}

function applyRouteState(parsed: ReturnType<typeof templateUrlSync.readFromRoute>) {
	templatesStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	templatesStore.pagination.currentPage = parsed.page
	templatesStore.pagination.rows = parsed.limit
	templatesStore.filter.limit = parsed.limit
	templatesStore.filter.offset = (parsed.page - 1) * parsed.limit
	templatesStore.filter.order_by = parsed.order_by as 'name' | undefined
	templatesStore.filter.order_dir = parsed.order_dir
}

templateUrlSync.watchExternalRouteChange((parsed) => {
	applyRouteState(parsed)
	templatesStore.fetchTemplates()
})

onMounted(() => {
	applyRouteState(templateUrlSync.readFromRoute())
	templatesStore.fetchTemplates()
})

watchDebounced(
	() => templatesStore.filter.name,
	async (newName) => {
		const normalized = (newName ?? '').trim()
		if (normalized === lastFetchedName) return
		lastFetchedName = normalized
		templatesStore.pagination.currentPage = 1
		templatesStore.filter.offset = 0
		syncUrl()
		templatesStore.fetchTemplates()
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
					v-model="templatesStore.filter.name"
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
			v-bind="{
				columns: headerTable,
				data: templates,
				loading: templatesStore.loading.table,
				hasError: Boolean(templatesStore.error),
				pagination: templatesStore.pagination
			}"
			:sort-key="templatesStore.filter.order_by ?? null"
			:sort-order="templatesStore.filter.order_dir ?? null"
			@update:page="onChangePage"
			@update:sort="onSort"
		>
			<template #col.name="prop">
				<div class="font-medium text-foreground">{{ prop.data.name }}</div>
				<span class="text-xs text-muted-foreground">{{ prop.data.cluster_name }}</span>
			</template>

			<template #col.labels="prop">
				<AppTableLabels :labels="prop.data.labels" />
			</template>

			<template #col.links_to_templates="prop">
				<div class="flex flex-row flex-wrap gap-1">
					<template
						v-if="
							prop.data.links_to_templates && prop.data.links_to_templates.length > 0
						"
					>
						<button
							v-for="link in prop.data.links_to_templates"
							:key="link.template_id"
							type="button"
							class="cursor-pointer"
							@click="openTemplateDetail(link.template_id)"
						>
							<UiBadge
								variant="secondary"
								class="hover:bg-accent text-xs font-normal"
							>
								{{ link.name }}
							</UiBadge>
						</button>
					</template>
					<span v-else class="text-muted-foreground">-</span>
				</div>
			</template>

			<template #col.item_count="prop">
				<UiButton
					variant="link"
					size="sm"
					class="h-auto p-0 text-primary gap-1 font-normal"
					@click="navigateToItems(prop.data)"
				>
					<UiIcon name="format-list-bulleted" size="14px" />
					<span>{{ prop.data.item_count ?? 0 }} Items</span>
				</UiButton>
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
									templatesStore.toggleTemplateModalForm(
										true,
										FormMode.UPDATE,
										prop.data
									)
								"
							>
								<UiIcon name="pencil-outline" size="16px" />
								<span>Edit Template</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer gap-2"
								@click="
									templatesStore.toggleTemplateModalForm(
										true,
										FormMode.CLONE,
										prop.data
									)
								"
							>
								<UiIcon name="content-copy" size="16px" />
								<span>Clone Template</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuSeparator />
							<UiDropdownMenuItem
								class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
								@click="toggleModalDelete(prop.data)"
							>
								<UiIcon name="delete-outline" size="16px" />
								<span>Delete Template</span>
							</UiDropdownMenuItem>
						</UiDropdownMenuContent>
					</UiDropdownMenu>
				</div>
			</template>
		</AppTable>
	</div>

	<ModalTemplateForm v-if="templatesStore.templateModalShow" />

	<ModalDetail
		v-if="showModalDetail"
		:show-modal="showModalDetail"
		:template="templatesStore.currentTemplate ?? null"
		@dismiss="toggleModalDetail(null)"
		@open-template="openTemplateDetail"
	/>

	<ModalConfirmationDelete
		:show-modal="showModalDelete"
		:message="`Are you sure you want to delete this template?\n\nTemplate: ${templatesStore.currentTemplate?.name}\n\nThis action cannot be undone.`"
		@dismiss="showModalDelete = false"
		@confirm="onDelete"
		confirm-text="Delete"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
