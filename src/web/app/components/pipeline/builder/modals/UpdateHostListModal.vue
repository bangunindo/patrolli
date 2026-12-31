<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { watchDebounced } from '@vueuse/core'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import HostModalDetail from '@/components/configuration/host/ModalDetail.vue'
import ActiveBadge from '@/components/pipeline/builder/ActiveBadge.vue'
import VirtualRows from '@/components/pipeline/builder/VirtualRows.vue'
import { Alert as UiAlert, AlertDescription as UiAlertDescription } from '@/components/ui/alert'
import { Button as UiButton } from '@/components/ui/button'
import { Checkbox as UiCheckbox } from '@/components/ui/checkbox'
import {
	Dialog as UiDialog,
	DialogContent as UiDialogContent,
	DialogDescription as UiDialogDescription,
	DialogFooter as UiDialogFooter,
	DialogHeader as UiDialogHeader,
	DialogTitle as UiDialogTitle
} from '@/components/ui/dialog'
import UiIcon from '@/components/ui/icon/Icon.vue'
import { Input as UiInput } from '@/components/ui/input'
import {
	Tabs as UiTabs,
	TabsList as UiTabsList,
	TabsTrigger as UiTabsTrigger
} from '@/components/ui/tabs'
import { STATUS_FILTER_OPTIONS } from '@/composables/usePipelineItemFilter'
import { parsePrimitiveJsonObjectEntries } from '@/composables/useUrlFilterSync'
import { useHostsStore } from '@/stores/hosts.store'
import { usePipelineBuildStore, type HostSelectorFilters } from '@/stores/pipeline.builder.store'
import type { IHost } from '@@/shared/types/host.type'

type HostTab = 'current' | 'remove' | 'add'
interface HostRow {
	id: string
	name: string
	host?: IHost
}

const TABS: Array<{ value: HostTab; label: string }> = [
	{ value: 'current', label: 'Current Hosts' },
	{ value: 'remove', label: 'Remove Hosts' },
	{ value: 'add', label: 'Add Hosts' }
]
/** Fewer rows than this leave the list without a scrollbar to load more with. */
const MIN_ADDABLE_ROWS = 20

const store = usePipelineBuildStore()
const hostsStore = useHostsStore()

const activeTab = ref<HostTab>('current')
const search = ref('')
const statusFilter = ref('')
const labelsFilter = ref<string>()
const templateFilter = ref<string[]>([])
const selected = ref(new Set<string>())
const reviewOpen = ref(false)
const resolvingAll = ref(false)
const localError = ref<string | null>(null)
const detailHost = ref<IHost | null>(null)
let selectionSeq = 0

const isOpen = computed(() => store.hostSelectorModalOpen)
const isSaving = computed(() => store.loadingResources.updatingSubset)
const isBusy = computed(() => isSaving.value || resolvingAll.value)
const displayError = computed(() => localError.value || store.selectorError)

const currentIds = computed(() => store.pipelineDetail?.host_ids || [])
const currentIdSet = computed(() => new Set(currentIds.value))

function toRow(id: string): HostRow {
	const host = store.hostById.get(id)
	return { id, name: host?.name || id, host }
}

const hostFilters = computed<HostSelectorFilters>(() => ({
	...(statusFilter.value ? { adm_status: statusFilter.value === 'active' ? 1 : 0 } : {}),
	...(labelsFilter.value ? { labels: labelsFilter.value } : {}),
	...(templateFilter.value.length > 0 ? { template_ids: templateFilter.value } : {})
}))
const hostFiltersKey = computed(() => JSON.stringify(hostFilters.value))
const serverSearchPending = computed(
	() =>
		search.value.trim() !== store.hostsSearchQuery ||
		hostFiltersKey.value !== JSON.stringify(store.hostsFilters)
)

const labelEntries = computed(() => parsePrimitiveJsonObjectEntries(labelsFilter.value))

/** Matches like the server: every label, any of the templates. */
function matchesFilters(host: IHost | undefined): boolean {
	const { adm_status, labels, template_ids } = hostFilters.value
	if (adm_status === undefined && !labels && !template_ids) return true
	if (!host) return false
	return (
		(adm_status === undefined || Number(host.adm_status) === adm_status) &&
		labelEntries.value.every(([key, value]) => host.labels?.[key] === value) &&
		(!template_ids ||
			Boolean(host.templates?.some((t) => template_ids.includes(t.template_id))))
	)
}

const currentRows = computed(() => currentIds.value.map(toRow))
const rows = computed<HostRow[]>(() => {
	if (activeTab.value === 'add') {
		return store.availableHosts
			.filter((host: IHost) => !currentIdSet.value.has(host.host_id))
			.map((host: IHost) => toRow(host.host_id))
	}
	const query = search.value.trim().toLowerCase()
	return currentRows.value.filter(
		({ name, host }) => (!query || name.toLowerCase().includes(query)) && matchesFilters(host)
	)
})

const isListLoading = computed(() =>
	activeTab.value === 'add'
		? store.loadingResources.hosts || store.loadingResources.hostsMore
		: store.loadingResources.pipelineHosts
)
const hasMoreAddable = computed(
	() => activeTab.value === 'add' && store.availableHosts.length < store.availableHostsTotal
)

// The host list may change under the selection, when another user edits the pipeline.
const selectedIds = computed(() =>
	Array.from(selected.value).filter(
		(id) => currentIdSet.value.has(id) === (activeTab.value === 'remove')
	)
)
const selectedRows = computed(() => selectedIds.value.map(toRow))
const removesEveryHost = computed(
	() => activeTab.value === 'remove' && selectedIds.value.length >= currentIds.value.length
)

const listKey = computed(() =>
	[activeTab.value, search.value.trim(), hostFiltersKey.value].join('\0')
)

// After an update, the changed hosts no longer belong to the tab they were selected in.
watch(currentIdSet, () => {
	selected.value = new Set(selectedIds.value)
})

function searchTemplates(query = '') {
	const clusterUrls = store.clusterUrl ? [store.clusterUrl] : undefined
	void hostsStore.fetchFilterTemplates(clusterUrls, query, templateFilter.value)
}

function clearErrors() {
	localError.value = null
	store.clearSelectorError()
}

function clearSelection() {
	selectionSeq++
	resolvingAll.value = false
	selected.value = new Set()
}

function resetView(tab: HostTab) {
	activeTab.value = tab
	search.value = ''
	statusFilter.value = ''
	labelsFilter.value = undefined
	templateFilter.value = []
	localError.value = null
	clearSelection()
}

watch(
	isOpen,
	(open) => {
		reviewOpen.value = false
		detailHost.value = null
		resetView('current')
		if (!open) return
		void store.ensurePipelineHostsLoaded()
		searchTemplates()
	},
	{ immediate: true }
)

function changeTab(tab: string | number) {
	if (isBusy.value || tab === activeTab.value) return
	clearErrors()
	resetView(tab as HostTab)
	// Always load on entry, as the last attempt may have failed.
	if (tab === 'add' && (serverSearchPending.value || !store.loadingResources.hosts)) {
		void store.searchSelectorHosts()
	}
}

function searchAddableHosts() {
	if (!isOpen.value || activeTab.value !== 'add' || !serverSearchPending.value) return
	void store.searchSelectorHosts(search.value, hostFilters.value)
}

watchDebounced(search, searchAddableHosts, { debounce: 300 })
watch(hostFiltersKey, searchAddableHosts)

// Core cannot leave out the pipeline's own hosts, so a page can contain nothing to add.
let lastAutoLoadCount = -1
watch(
	[activeTab, isListLoading, () => rows.value.length, () => store.availableHosts.length] as const,
	([tab, loading, rowCount, loadedCount]) => {
		if (loading || tab !== 'add') {
			if (tab !== 'add' || store.loadingResources.hosts) lastAutoLoadCount = -1
			return
		}
		if (!isOpen.value || store.selectorError) return
		if (!hasMoreAddable.value || rowCount >= MIN_ADDABLE_ROWS) return
		// No progress means that the last page failed. The user can retry with "Load more".
		if (loadedCount === lastAutoLoadCount) return
		lastAutoLoadCount = loadedCount
		void store.loadMoreSelectorHosts()
	}
)

function loadMore() {
	if (hasMoreAddable.value && !isListLoading.value) void store.loadMoreSelectorHosts()
}

function toggle(id: string) {
	if (isBusy.value) return
	clearErrors()
	const next = new Set(selected.value)
	if (!next.delete(id)) next.add(id)
	selected.value = next
}

async function selectAll() {
	if (isBusy.value) return
	clearErrors()
	let ids = rows.value.map((row) => row.id)
	if (hasMoreAddable.value) {
		const seq = selectionSeq
		resolvingAll.value = true
		try {
			const allIds = await store.resolveAllSelectorHostIds(search.value, hostFilters.value)
			if (seq !== selectionSeq) return
			ids = allIds.filter((id) => !currentIdSet.value.has(id))
		} catch (err: any) {
			if (seq === selectionSeq) localError.value = err?.message || 'Failed to load all hosts.'
			return
		} finally {
			if (seq === selectionSeq) resolvingAll.value = false
		}
	}
	selected.value = new Set([...selected.value, ...ids])
}

function onRowClick(row: HostRow) {
	if (activeTab.value !== 'current') toggle(row.id)
	else if (row.host) detailHost.value = row.host
}

function openReview() {
	if (isBusy.value || selectedIds.value.length === 0 || removesEveryHost.value) return
	clearErrors()
	reviewOpen.value = true
}

async function applyChange() {
	if (isBusy.value || selectedIds.value.length === 0 || removesEveryHost.value) return
	const changed = new Set(selectedIds.value)
	const nextIds =
		activeTab.value === 'remove'
			? currentIds.value.filter((id) => !changed.has(id))
			: [...currentIds.value, ...changed]
	await store.applyPipelineHosts(nextIds)
	// On failure, the reason is shown above the list and the selection is kept.
	reviewOpen.value = false
}

function close() {
	if (!isSaving.value) store.closeHostSelectorModal()
}

function closeReview() {
	if (!isSaving.value) reviewOpen.value = false
}
</script>

<template>
	<UiDialog
		:open="isOpen && !store.subsetConfirmation.isOpen"
		@update:open="(open) => !open && close()"
	>
		<UiDialogContent
			class="sm:max-w-2xl p-0 gap-0 overflow-hidden flex flex-col h-[min(640px,85vh)]"
		>
			<UiDialogHeader
				class="px-5 py-4 border-b border-border space-y-1 pr-12"
				data-testid="update-host-list"
			>
				<UiDialogTitle class="text-base font-semibold text-foreground">
					Update Host List
				</UiDialogTitle>
				<UiDialogDescription class="text-xs text-muted-foreground">
					{{ currentIds.length }} hosts are attached to this pipeline.
				</UiDialogDescription>
			</UiDialogHeader>

			<div class="px-5 pt-4 pb-3 border-b border-border flex flex-col gap-3">
				<!-- Focus returns to the first tab after a review, which must not switch to it. -->
				<UiTabs
					:model-value="activeTab"
					activation-mode="manual"
					@update:model-value="changeTab"
				>
					<UiTabsList class="w-full">
						<UiTabsTrigger
							v-for="tab in TABS"
							:key="tab.value"
							:value="tab.value"
							:disabled="isBusy"
							class="flex-1 text-xs"
						>
							{{ tab.label }}
						</UiTabsTrigger>
					</UiTabsList>
				</UiTabs>

				<div class="relative">
					<UiIcon
						name="magnify"
						size="14px"
						class="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
					/>
					<UiInput
						v-model="search"
						type="text"
						placeholder="Search hosts by name..."
						class="h-9 pl-8 text-xs"
						:disabled="isBusy"
					/>
				</div>
				<div class="grid grid-cols-3 gap-2">
					<AppInputAutocomplete
						v-model="statusFilter"
						:options="STATUS_FILTER_OPTIONS"
						placeholder="All Statuses"
						:disabled="isBusy"
						clearable
						data-testid="filter-status"
					/>
					<AppFilterLabels
						v-model="labelsFilter"
						placeholder="All Labels"
						:disabled="isBusy"
						data-testid="filter-labels"
					/>
					<AppInputAutocomplete
						v-model="templateFilter"
						:options="hostsStore.selection.filterTemplates"
						:loading="hostsStore.loading.filterTemplates"
						placeholder="All Templates"
						:disabled="isBusy"
						multiple
						:max-visible-tags="1"
						remote
						clearable
						data-testid="filter-templates"
						@search="searchTemplates"
					/>
				</div>

				<UiAlert v-if="displayError" variant="destructive" class="py-2 px-3">
					<UiAlertDescription class="text-xs font-medium">
						{{ displayError }}
					</UiAlertDescription>
				</UiAlert>
			</div>

			<div
				v-if="activeTab !== 'current'"
				class="px-5 py-2 border-b border-border bg-muted/40 flex items-center justify-between text-xs"
			>
				<span class="text-muted-foreground">
					{{ selectedIds.length }} hosts selected to {{ activeTab }}
				</span>
				<div class="flex items-center gap-2">
					<UiButton
						variant="outline"
						size="xs"
						:disabled="
							isBusy ||
							isListLoading ||
							rows.length === 0 ||
							(activeTab === 'add' && serverSearchPending)
						"
						@click="selectAll"
					>
						{{ resolvingAll ? 'Selecting...' : 'Select All' }}
					</UiButton>
					<UiButton
						variant="outline"
						size="xs"
						:disabled="isBusy || selectedIds.length === 0"
						@click="clearSelection"
					>
						Clear
					</UiButton>
				</div>
			</div>

			<div
				v-if="rows.length === 0 && !hasMoreAddable"
				class="flex-1 flex items-center justify-center text-xs text-muted-foreground"
			>
				{{ isListLoading ? 'Loading hosts...' : 'No hosts found.' }}
			</div>
			<VirtualRows
				v-else
				:items="rows"
				:item-height="44"
				:get-key="(row) => row.id"
				:reset-key="listKey"
				class="flex-1 min-h-0"
				@near-end="loadMore"
			>
				<template #default="{ item: row }">
					<div
						class="h-full flex items-center gap-3 px-5 transition-colors hover:bg-accent/60"
						:class="{
							'cursor-pointer': activeTab !== 'current' || row.host,
							'bg-sky-50/80 dark:bg-sky-950/40': selected.has(row.id)
						}"
						data-testid="host-row"
						@click="onRowClick(row)"
					>
						<UiCheckbox
							v-if="activeTab !== 'current'"
							:model-value="selected.has(row.id)"
							:disabled="isBusy"
							:aria-label="`Select ${row.name}`"
							@click.stop
							@update:model-value="toggle(row.id)"
						/>
						<span class="flex-1 min-w-0 text-xs font-medium text-foreground truncate">
							{{ row.name }}
						</span>
						<ActiveBadge v-if="row.host" :active="Number(row.host.adm_status) === 1" />
						<UiIcon
							v-if="activeTab === 'current' && row.host"
							name="chevron-right"
							size="14px"
							class="text-muted-foreground shrink-0"
						/>
					</div>
				</template>
				<template #footer>
					<div v-if="hasMoreAddable" class="py-2 text-center">
						<UiButton
							variant="link"
							size="xs"
							:disabled="isListLoading || isBusy"
							@click="loadMore"
						>
							{{ isListLoading ? 'Loading hosts...' : 'Load more' }}
						</UiButton>
					</div>
				</template>
			</VirtualRows>

			<UiDialogFooter
				class="flex-row items-center justify-between sm:justify-between px-5 py-3 border-t border-border bg-muted/40 gap-2"
			>
				<span class="text-xs text-muted-foreground">
					<template v-if="removesEveryHost && currentIds.length > 0">
						At least one host must stay in the pipeline.
					</template>
				</span>
				<div class="flex items-center gap-2">
					<UiButton variant="outline" size="sm" :disabled="isSaving" @click="close">
						Close
					</UiButton>
					<UiButton
						v-if="activeTab !== 'current'"
						:variant="activeTab === 'remove' ? 'destructive' : 'default'"
						size="sm"
						:disabled="isBusy || selectedIds.length === 0 || removesEveryHost"
						data-testid="review-hosts"
						@click="openReview"
					>
						{{ activeTab === 'remove' ? 'Remove' : 'Add' }} ({{ selectedIds.length }})
					</UiButton>
				</div>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>

	<UiDialog
		:open="isOpen && reviewOpen && !store.subsetConfirmation.isOpen"
		@update:open="(open) => !open && closeReview()"
	>
		<UiDialogContent class="z-[60] sm:max-w-md p-6 flex flex-col gap-4" overlay-class="z-[60]">
			<UiDialogHeader data-testid="confirm-hosts">
				<UiDialogTitle class="text-base font-semibold text-foreground">
					{{ activeTab === 'remove' ? 'Remove' : 'Add' }}
					{{ selectedRows.length }}
					{{ selectedRows.length === 1 ? 'Host' : 'Hosts' }}?
				</UiDialogTitle>
				<UiDialogDescription class="text-xs text-muted-foreground">
					{{
						activeTab === 'remove'
							? 'These hosts will be removed from the pipeline:'
							: 'These hosts will be added to the pipeline:'
					}}
				</UiDialogDescription>
			</UiDialogHeader>

			<VirtualRows
				:items="selectedRows"
				:item-height="36"
				:get-key="(row) => row.id"
				class="max-h-[288px] rounded-md border border-border"
				:style="{ height: `${selectedRows.length * 36 + 2}px` }"
			>
				<template #default="{ item: row }">
					<div
						class="h-full flex items-center px-3 text-xs text-foreground"
						data-testid="confirm-host-row"
					>
						<span class="truncate">{{ row.name }}</span>
					</div>
				</template>
			</VirtualRows>

			<UiDialogFooter class="flex-row items-center justify-end gap-2">
				<UiButton variant="outline" size="sm" :disabled="isSaving" @click="closeReview">
					Cancel
				</UiButton>
				<UiButton
					:variant="activeTab === 'remove' ? 'destructive' : 'default'"
					size="sm"
					:disabled="isSaving"
					data-testid="confirm-hosts-apply"
					@click="applyChange"
				>
					{{
						isSaving
							? 'Saving...'
							: activeTab === 'remove'
								? 'Remove Hosts'
								: 'Add Hosts'
					}}
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>

	<HostModalDetail
		v-if="detailHost"
		:show-modal="true"
		:host="detailHost"
		@dismiss="detailHost = null"
	/>
</template>
