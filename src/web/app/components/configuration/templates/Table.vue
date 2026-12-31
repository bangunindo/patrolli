<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'

import { useTemplatesStore } from '@/stores/templates.store'

import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import ModalDetail from '@/components/configuration/templates/ModalDetail.vue'
import ModalTemplateForm from '@/components/configuration/templates/ModalForm.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { FormMode } from '@@/shared/types/app.type'
import type { ITemplate } from '@@/shared/types/template.type'
import { watchDebounced } from '@vueuse/core'

const router = useRouter()

const templatesStore = useTemplatesStore()
const { confirm } = useConfirm()
const { confirmEdit } = useEditConfirm('Template')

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

const getTemplateKey = (template: ITemplate) =>
	makeClusterCompositeKey(template.template_id, template.cluster_url)

const {
	selectedItems: selectedTemplates,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedTemplateKey,
	bulkActionLoading,
	refetchAndClampPage: refetchTemplatesAndClampPage,
	onBulkDelete
} = useTableBulkActions<ITemplate>({
	items: () => templatesStore.templates,
	totalRecords: () => templatesStore.pagination.totalRecords,
	getKey: getTemplateKey,
	fetchAllMatching: () => templatesStore.fetchAllMatchingTemplates(),
	singularLabel: 'template',
	pluralLabel: 'templates',
	deleteItems: (targets, onProgress) => templatesStore.bulkDeleteTemplates(targets, onProgress),
	paginationClamp: {
		fetchPage: () => templatesStore.fetchTemplates(),
		hasError: () => Boolean(templatesStore.tableError),
		pagination: templatesStore.pagination,
		setOffset: (offset) => {
			templatesStore.filter.offset = offset
		},
		syncUrl
	}
})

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
	showModalDetail.value = Boolean(template)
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

async function onEditFromDetail(template: ITemplate) {
	if (!(await confirmEdit(template.name))) return
	showModalDetail.value = false
	templatesStore.toggleTemplateModalForm(true, FormMode.UPDATE, template)
}

function toggleModalDelete(template: ITemplate | null = null) {
	if (!template) return

	void confirm({
		title: 'Delete',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete this template?\nTemplate: ${template.name}\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const clusterUrl = template.cluster_url
			const targetKey = getTemplateKey(template)
			const res = await templatesStore.deleteTemplate(
				template.template_id ?? '',
				clusterUrl ? [clusterUrl] : undefined
			)
			if (res?.success === false) return
			removeSelectedTemplateKey(targetKey)
			await refetchTemplatesAndClampPage()
		}
	})
}

let lastFetchedName = templatesStore.filter.name ?? ''

const hasActiveFilter = computed(() => Boolean(templatesStore.filter.name?.trim()))

function resetFilter() {
	templatesStore.filter.name = undefined
	lastFetchedName = ''
	clearSelection()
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
	clearSelection()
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
		clearSelection()
		templatesStore.pagination.currentPage = 1
		templatesStore.filter.offset = 0
		syncUrl()
		templatesStore.fetchTemplates()
	},
	{
		debounce: 500
	}
)

templatesStore.$onAction((context) => {
	if (context.name === 'fetchTemplates') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})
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

		<AppBulkActionBar
			v-if="effectiveSelectedCount > 0"
			:selected-count="effectiveSelectedCount"
			:total-count="templatesStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			:show-update-status="false"
			singular-label="template"
			plural-label="templates"
			test-id="template-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@delete="onBulkDelete"
		/>

		<AppTable
			v-bind="{
				columns: headerTable,
				data: templates,
				loading: templatesStore.loading.table,
				hasError: Boolean(templatesStore.tableError),
				pagination: templatesStore.pagination
			}"
			:selected="selectedTemplates"
			:selection-key="getTemplateKey"
			use-selection
			row-clickable
			@row-click="toggleModalDetail"
			:sort-key="templatesStore.filter.order_by ?? null"
			:sort-order="templatesStore.filter.order_dir ?? null"
			@update:selected="onUpdateSelected"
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
		show-edit
		@dismiss="toggleModalDetail(null)"
		@edit="onEditFromDetail"
		@open-template="openTemplateDetail"
	/>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
