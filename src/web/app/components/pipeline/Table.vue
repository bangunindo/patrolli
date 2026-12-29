<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { watchDebounced } from '@vueuse/core'
import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus, { type IBulkStatusOption } from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import PipelineAccessModal from '@/components/pipeline/access/PipelineAccessModal.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { usePipelinePermissionStore } from '@/stores/pipeline-permission.store'
import { usePipelineStore } from '@/stores/pipelines.store'
import { FormMode } from '@@/shared/types/app.type'
import type { IPipelinePermissions } from '@@/shared/types/pipeline-access.type'
import type { IPipelineItem } from '@@/shared/types/pipeline.type'

const route = useRoute()
const router = useRouter()
const pipelineStore = usePipelineStore()
const permissionStore = usePipelinePermissionStore()
const { confirm } = useConfirm()
const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)

const pipelineUrlSync = useUrlFilterSync(
	{
		name: { type: 'string' }
	},
	{
		allowedSortKeys: ['name', 'status']
	}
)

function syncUrl() {
	pipelineUrlSync.syncToRoute({
		filters: {
			name: pipelineStore.filter.name
		},
		page: pipelineStore.pagination.currentPage,
		limit: pipelineStore.pagination.rows,
		order_by: pipelineStore.filter.order_by,
		order_dir: pipelineStore.filter.order_dir
	})
}

const getPipelineKey = (pipeline: IPipelineItem) =>
	makeClusterCompositeKey(pipeline.id, pipeline.cluster_url)

const pipelineBulkStatusOptions: IBulkStatusOption[] = [
	{
		value: 1,
		label: 'Running',
		description: 'Start selected pipelines',
		dotClass: 'bg-emerald-500'
	},
	{
		value: 0,
		label: 'Stopped',
		description: 'Stop selected pipelines',
		dotClass: 'bg-rose-500'
	}
]

const {
	selectedItems: selectedPipelines,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedPipelineKey,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	refetchAndClampPage: refetchPipelinesAndClampPage,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IPipelineItem>({
	items: () => pipelineStore.pipelines,
	totalRecords: () => pipelineStore.pagination.totalRecords,
	getKey: getPipelineKey,
	fetchAllMatching: () => pipelineStore.fetchAllMatchingPipelines(getClusterUrls()),
	singularLabel: 'pipeline',
	pluralLabel: 'pipelines',
	statusLabels: { active: 'Running', inactive: 'Stopped' },
	updateStatus: (targets, status, onProgress) =>
		pipelineStore.bulkUpdatePipelineStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => pipelineStore.bulkDeletePipelines(targets, onProgress),
	paginationClamp: {
		fetchPage: () => pipelineStore.fetchPipelines(getClusterUrls()),
		hasError: () => Boolean(pipelineStore.tableError),
		pagination: pipelineStore.pagination,
		setOffset: (offset) => {
			pipelineStore.filter.offset = offset
		},
		syncUrl
	}
})

const showModalStatus = ref(false)
const pendingStatusAction = ref<'start' | 'stop'>('start')
const pendingSingleStatusPipeline = ref<IPipelineItem | null>(null)

function promptStatusSingle(pipeline: IPipelineItem, action: 'start' | 'stop') {
	pendingStatusAction.value = action
	pendingSingleStatusPipeline.value = pipeline
	showModalStatus.value = true
}

const statusModalTitle = computed(() => {
	const actionText = pendingStatusAction.value === 'start' ? 'Start' : 'Stop'
	return `${actionText} Pipeline`
})

const statusModalMessage = computed(() => {
	const actionText = pendingStatusAction.value === 'start' ? 'start' : 'stop'
	return `Are you sure you want to ${actionText} the pipeline "${pendingSingleStatusPipeline.value?.name}"?`
})

async function onStatusConfirm() {
	if (pendingSingleStatusPipeline.value) {
		await pipelineStore.togglePipelineStatus(
			pendingSingleStatusPipeline.value.id,
			pendingSingleStatusPipeline.value.cluster_url
		)
	}
	showModalStatus.value = false
}

const headerTable = [
	{
		key: 'name',
		title: 'Pipeline Name',
		sortable: true
	},
	{
		key: 'status',
		title: 'Status',
		sortable: true
	},
	{
		key: 'assigned_resources',
		title: 'Assigned Resources'
	},
	{
		key: 'last_update',
		title: 'Last Update'
	}
]

function onChangePage(payload: { limit: number; offset: number; page?: number }) {
	if (payload.page !== undefined) {
		pipelineStore.pagination.currentPage = payload.page
	}
	pipelineStore.pagination.rows = payload.limit
	if (
		pipelineStore.filter.offset !== payload.offset ||
		pipelineStore.filter.limit !== payload.limit
	) {
		pipelineStore.filter.limit = payload.limit
		pipelineStore.filter.offset = payload.offset
		syncUrl()
		pipelineStore.fetchPipelines(getClusterUrls())
	}
}

function onSort(payload: { key?: string; order?: 'asc' | 'desc' | null }) {
	pipelineStore.filter.order_by = (payload.key as any) ?? undefined
	pipelineStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	pipelineStore.fetchPipelines(getClusterUrls())
}

let lastFetchedName = pipelineStore.filter.name ?? ''

const hasActiveFilter = computed(() => Boolean(pipelineStore.filter.name?.trim()))

async function onFilter() {
	lastFetchedName = (pipelineStore.filter.name ?? '').trim()
	clearSelection()
	pipelineStore.pagination.currentPage = 1
	pipelineStore.filter.offset = 0
	syncUrl()
	pipelineStore.fetchPipelines(getClusterUrls())
}

function resetFilter() {
	pipelineStore.filter.name = undefined
	lastFetchedName = ''
	onFilter()
}

function applyRouteState(parsed: ReturnType<typeof pipelineUrlSync.readFromRoute>) {
	pipelineStore.filter.name = parsed.filters.name
	lastFetchedName = parsed.filters.name ?? ''
	pipelineStore.pagination.currentPage = parsed.page
	pipelineStore.pagination.rows = parsed.limit
	pipelineStore.filter.limit = parsed.limit
	pipelineStore.filter.offset = (parsed.page - 1) * parsed.limit
	pipelineStore.filter.order_by = parsed.order_by as any
	pipelineStore.filter.order_dir = parsed.order_dir
}

pipelineUrlSync.watchExternalRouteChange((parsed) => {
	clearSelection()
	applyRouteState(parsed)
	pipelineStore.fetchPipelines(getClusterUrls())
})

onMounted(() => {
	permissionStore.clear()
	applyRouteState(pipelineUrlSync.readFromRoute())
	pipelineStore.fetchPipelines(getClusterUrls())
})

watchDebounced(
	() => pipelineStore.filter.name,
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

pipelineStore.$onAction((context) => {
	if (context.name == 'fetchPipelines') {
		context.after(() => {
			syncWithCurrentItems()
		})
	}
})

// Loaded when a row menu opens, so the list does not need one request per row. A known role
// is reloaded too, because it may have changed.
function onActionMenuToggle(open: boolean, pipeline: IPipelineItem) {
	if (open) void permissionStore.load(pipeline.id, pipeline.cluster_url)
}

function can(pipeline: IPipelineItem, permission: keyof IPipelinePermissions) {
	return (
		permissionStore.isLoaded(pipeline.id, pipeline.cluster_url) &&
		permissionStore.permissionsFor(pipeline.id, pipeline.cluster_url)[permission]
	)
}

const accessModalOpen = ref(false)
const accessPipeline = ref<IPipelineItem | null>(null)

function openAccessModal(pipeline: IPipelineItem) {
	accessPipeline.value = pipeline
	accessModalOpen.value = true
}

async function onAccessModalClosed(hasChanges: boolean, accessLost: boolean) {
	if (accessLost && accessPipeline.value) {
		removeSelectedPipelineKey(getPipelineKey(accessPipeline.value))
	}
	if (hasChanges || accessLost) await refetchPipelinesAndClampPage()
}

async function navigateToBuilder(pipeline?: IPipelineItem) {
	if (!pipeline?.id) {
		router.push('/pipeline')
		return
	}

	const cUrl = pipeline.cluster_url || ''
	try {
		const detail = await pipelineStore.openPipelineDetail(pipeline.id, cUrl)
		if (detail?.canvases && detail.canvases.length > 0) {
			const sortedCanvases = [...detail.canvases].sort((a, b) => {
				return new Date(b.last_updated).getTime() - new Date(a.last_updated).getTime()
			})
			const latestCanvasId = sortedCanvases[0]?.canvas_id
			if (latestCanvasId) {
				router.push({
					path: `/pipeline/${pipeline.id}/builder/${latestCanvasId}`,
					query: cUrl ? { cluster_url: cUrl } : undefined
				})
				return
			}
		}
	} catch (err) {
		console.error('Failed to resolve latest canvas for pipeline:', err)
	}

	// Fallback if no canvas returned
	router.push({
		path: `/pipeline/${pipeline.id}/builder/default`,
		query: cUrl ? { cluster_url: cUrl } : undefined
	})
}

function promptDeleteSingle(pipeline: IPipelineItem) {
	void confirm({
		title: 'Delete Pipeline',
		badge: 'Delete',
		badgeTone: 'destructive',
		description: `Are you sure you want to delete the pipeline "${pipeline.name}"?\nThis action cannot be undone.`,
		confirmText: 'Delete',
		cancelText: 'Cancel',
		confirmVariant: 'destructive',
		onConfirm: async () => {
			const deleted = await pipelineStore.deletePipeline(pipeline.id, pipeline.cluster_url)
			if (!deleted) return
			removeSelectedPipelineKey(getPipelineKey(pipeline))
			await refetchPipelinesAndClampPage()
		}
	})
}
</script>

<template>
	<div class="flex flex-col gap-4 w-full lg:min-h-0">
		<!-- Toolbar: Search & Bulk Actions -->
		<div
			class="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-3 w-full"
		>
			<div
				class="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 w-full md:flex-1"
			>
				<!-- Search -->
				<div class="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
					<UiIcon
						name="magnify"
						size="18px"
						class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
					/>
					<UiInput
						v-model="pipelineStore.filter.name"
						placeholder="Search pipeline by name..."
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
		</div>

		<AppBulkActionBar
			v-if="effectiveSelectedCount > 0"
			:selected-count="effectiveSelectedCount"
			:total-count="pipelineStore.pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="pipeline"
			plural-label="pipelines"
			test-id="pipeline-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<AppTable
			v-bind="{
				columns: headerTable,
				data: pipelineStore.pipelines,
				loading: pipelineStore.loading.table,
				hasError: Boolean(pipelineStore.tableError),
				pagination: pipelineStore.pagination
			}"
			:selected="selectedPipelines"
			:selection-key="getPipelineKey"
			use-selection
			use-action
			:sort-key="pipelineStore.filter.order_by ?? null"
			:sort-order="pipelineStore.filter.order_dir ?? null"
			@update:selected="onUpdateSelected"
			@update:sort="onSort"
			@update:page="onChangePage"
		>
			<!-- Col: Pipeline Name & Code -->
			<template #col.name="prop">
				<div class="flex flex-col gap-0.5">
					<div
						class="font-semibold text-sm cursor-pointer text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
						@click="navigateToBuilder(prop.data)"
					>
						{{ prop.data.name }}
					</div>
					<span class="text-xs text-slate-400 font-mono">{{ prop.data.code }}</span>
				</div>
			</template>

			<!-- Col: Status Badge (Figma Colors) -->
			<template #col.status="prop">
				<span
					v-if="prop.data.status === 'running'"
					class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#EAF7EF] text-[#32B062] dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200/50 dark:border-emerald-800/50"
				>
					Running
				</span>
				<span
					v-else-if="prop.data.status === 'stopped'"
					class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F8E8E9] text-[#B91A24] dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200/50 dark:border-rose-800/50"
				>
					Stopped
				</span>
				<span
					v-else
					class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FEF3C7] text-[#D97706] dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200/50 dark:border-amber-800/50"
				>
					Draft
				</span>
			</template>

			<!-- Col: Assigned Resources (Figma Design) -->
			<template #col.assigned_resources="prop">
				<span class="text-xs font-medium text-slate-800 dark:text-slate-200">
					{{ prop.data.assignedHostsCount ?? prop.data.assignedHosts?.length ?? 0 }}
					Hosts ·
					{{ prop.data.assignedSinksCount ?? prop.data.assignedSinks?.length ?? 0 }}
					Sinks
				</span>
			</template>

			<!-- Col: Last Update -->
			<template #col.last_update="prop">
				<span class="text-xs font-medium text-slate-600 dark:text-slate-400">
					{{ prop.data.lastUpdate }}
				</span>
			</template>

			<!-- Col: Action Menu -->
			<template #col.action="prop">
				<div class="flex flex-row justify-end">
					<UiDropdownMenu
						@update:open="(open: boolean) => onActionMenuToggle(open, prop.data)"
					>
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
								v-if="can(prop.data, 'canEdit')"
								data-testid="pipeline-action-edit"
								class="cursor-pointer gap-2"
								@click="
									pipelineStore.togglePipelineModalForm(
										true,
										FormMode.UPDATE,
										prop.data
									)
								"
							>
								<UiIcon name="pencil-outline" size="16px" />
								<span>Edit Pipeline</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer gap-2"
								@click="navigateToBuilder(prop.data)"
							>
								<UiIcon name="vector-polyline" size="16px" />
								<span>Open in Builder</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer gap-2"
								data-testid="pipeline-action-manage-access"
								@click="openAccessModal(prop.data)"
							>
								<UiIcon name="account-multiple-outline" size="16px" />
								<span>Manage Access</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								v-if="can(prop.data, 'canOperate')"
								data-testid="pipeline-action-status"
								class="cursor-pointer gap-2"
								@click="
									promptStatusSingle(
										prop.data,
										prop.data.status === 'running' ? 'stop' : 'start'
									)
								"
							>
								<UiIcon
									:name="
										prop.data.status === 'running'
											? 'stop-circle-outline'
											: 'play-circle-outline'
									"
									size="16px"
								/>
								<span>{{
									prop.data.status === 'running'
										? 'Stop Pipeline'
										: 'Start Pipeline'
								}}</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuSeparator v-if="can(prop.data, 'canDelete')" />
							<UiDropdownMenuItem
								v-if="can(prop.data, 'canDelete')"
								data-testid="pipeline-action-delete"
								class="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
								@click="promptDeleteSingle(prop.data)"
							>
								<UiIcon name="delete-outline" size="16px" />
								<span>Delete Pipeline</span>
							</UiDropdownMenuItem>
						</UiDropdownMenuContent>
					</UiDropdownMenu>
				</div>
			</template>
		</AppTable>

		<PipelineAccessModal
			v-model:open="accessModalOpen"
			:pipeline-id="accessPipeline?.id ?? null"
			:pipeline-name="accessPipeline?.name"
			:cluster-url="accessPipeline?.cluster_url"
			@closed="onAccessModalClosed"
		/>

		<!-- Confirmation Modal Status (Start / Stop Pipeline) -->
		<UiDialog v-model:open="showModalStatus">
			<UiDialogContent class="sm:max-w-md">
				<UiDialogHeader>
					<UiDialogTitle>{{ statusModalTitle }}</UiDialogTitle>
				</UiDialogHeader>

				<div class="py-4 text-center whitespace-pre-wrap text-sm text-muted-foreground">
					{{ statusModalMessage }}
				</div>

				<UiDialogFooter class="flex flex-row gap-2 justify-end">
					<UiButton variant="outline" size="sm" @click="showModalStatus = false">
						Cancel
					</UiButton>
					<UiButton
						size="sm"
						:variant="pendingStatusAction === 'start' ? 'default' : 'secondary'"
						:class="
							pendingStatusAction === 'stop'
								? 'bg-amber-600 hover:bg-amber-700 text-white'
								: ''
						"
						@click="onStatusConfirm"
					>
						{{ pendingStatusAction === 'start' ? 'Start' : 'Stop' }}
					</UiButton>
				</UiDialogFooter>
			</UiDialogContent>
		</UiDialog>

		<AppModalBulkStatus
			:show-modal="showBulkStatusModal"
			:selected-count="effectiveSelectedCount"
			:loading="bulkActionLoading"
			:progress-text="bulkStatusProgressText"
			title="Update Pipeline Status"
			singular-label="pipeline"
			plural-label="pipelines"
			radio-name="bulk_pipeline_status"
			:options="pipelineBulkStatusOptions"
			@dismiss="showBulkStatusModal = false"
			@confirm="onConfirmBulkStatus"
		/>
	</div>
</template>

<style scoped>
:deep(th > div.flex.flex-row.items-center > div) {
	width: unset;
}
</style>
