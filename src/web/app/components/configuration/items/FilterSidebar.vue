<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script lang="ts">
import type { ItemHealthFilterState } from '@@/shared/constants/items.constant'
import type { ItemType } from '@@/shared/types/item.type'

export interface ItemSidebarFilterValue {
	monitored_by?: string
	adm_status?: number
	states?: ItemHealthFilterState[]
	types?: ItemType[]
	host_ids?: string[]
	endpoint_ids?: string[]
	listener_ids?: string[]
	template_ids?: string[]
	labels?: string
}
</script>

<script setup lang="ts">
import {
	areLabelsJsonEqual,
	areStringArraysEqual,
	normalizeAdmStatus,
	normalizeLabelsJson,
	normalizeStringArray
} from '@/app/helpers/filter.helper'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'
import AppFilterSidebar from '@/components/app/AppFilterSidebar.vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import UiButton from '@/components/ui/button/Button.vue'
import UiSeparator from '@/components/ui/separator/Separator.vue'
import { useFilterModel } from '@/composables/useFilterModel'
import { useFilterSidebarDraft } from '@/composables/useFilterSidebarDraft'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import { ITEM_HEALTH_FILTER_OPTIONS } from '@@/shared/constants/items.constant'
import type { IClusterNodeSelect } from '@@/shared/types/cluster.type'
import type { IEndpointSelect } from '@@/shared/types/endpoint.type'
import type { IHostSelect } from '@@/shared/types/host.type'
import type { IListenerSelect } from '@@/shared/types/listener.type'
import type { ITemplateSelect } from '@@/shared/types/template.type'
import { computed, useId, watch } from 'vue'

const props = withDefaults(
	defineProps<{
		desktopOpen?: boolean
		mobileOpen?: boolean
		appliedFilters: ItemSidebarFilterValue
		activeCount?: number
		nodes: IClusterNodeSelect[]
		types: Array<{ label: string; value: ItemType }>
		hosts: IHostSelect[]
		endpoints: IEndpointSelect[]
		listeners: IListenerSelect[]
		templates: ITemplateSelect[]
		loadingNodes?: boolean
		loadingHosts?: boolean
		loadingEndpoints?: boolean
		loadingListeners?: boolean
		loadingTemplates?: boolean
	}>(),
	{
		desktopOpen: true,
		mobileOpen: false,
		activeCount: 0,
		loadingNodes: false,
		loadingHosts: false,
		loadingEndpoints: false,
		loadingListeners: false,
		loadingTemplates: false
	}
)

const emit = defineEmits<{
	'update:desktopOpen': [value: boolean]
	'update:mobileOpen': [value: boolean]
	apply: [value: ItemSidebarFilterValue]
	reset: []
	'search-hosts': [query: string, selectedIds: string[]]
	'search-endpoints': [query: string, hostIds: string[] | undefined, selectedIds: string[]]
	'search-listeners': [query: string, selectedIds: string[]]
	'search-templates': [query: string, selectedIds: string[]]
	'hosts-change': [hostIds: string[] | undefined, endpointIds: string[] | undefined]
}>()

const labelsFieldId = useId()

function createEmptyFilter(): ItemSidebarFilterValue {
	return {
		monitored_by: undefined,
		adm_status: undefined,
		states: undefined,
		types: undefined,
		host_ids: undefined,
		endpoint_ids: undefined,
		listener_ids: undefined,
		template_ids: undefined,
		labels: undefined
	}
}

function normalizeFilter(value: ItemSidebarFilterValue): ItemSidebarFilterValue {
	return {
		monitored_by: value.monitored_by?.trim() || undefined,
		adm_status: normalizeAdmStatus(value.adm_status),
		states: normalizeStringArray(value.states),
		types: normalizeStringArray(value.types),
		host_ids: normalizeStringArray(value.host_ids),
		endpoint_ids: normalizeStringArray(value.endpoint_ids),
		listener_ids: normalizeStringArray(value.listener_ids),
		template_ids: normalizeStringArray(value.template_ids),
		labels: normalizeLabelsJson(value.labels)
	}
}

function hasFilterValues(value: ItemSidebarFilterValue): boolean {
	const normalized = normalizeFilter(value)
	return Boolean(
		normalized.monitored_by ||
		normalized.adm_status !== undefined ||
		normalized.states?.length ||
		normalized.types?.length ||
		normalized.host_ids?.length ||
		normalized.endpoint_ids?.length ||
		normalized.listener_ids?.length ||
		normalized.template_ids?.length ||
		normalized.labels
	)
}

function isFilterEqual(a: ItemSidebarFilterValue, b: ItemSidebarFilterValue): boolean {
	return (
		a.monitored_by === b.monitored_by &&
		a.adm_status === b.adm_status &&
		areStringArraysEqual(a.states, b.states) &&
		areStringArraysEqual(a.types, b.types) &&
		areStringArraysEqual(a.host_ids, b.host_ids) &&
		areStringArraysEqual(a.endpoint_ids, b.endpoint_ids) &&
		areStringArraysEqual(a.listener_ids, b.listener_ids) &&
		areStringArraysEqual(a.template_ids, b.template_ids) &&
		areLabelsJsonEqual(a.labels, b.labels)
	)
}

const { draft, hasPendingChanges, hasAnyFilter, syncFromApplied, resetDraft, onApply, onReset } =
	useFilterSidebarDraft<ItemSidebarFilterValue>({
		createEmpty: createEmptyFilter,
		appliedFilters: () => props.appliedFilters,
		normalize: normalizeFilter,
		isEqual: isFilterEqual,
		hasValues: hasFilterValues,
		mobileOpen: () => props.mobileOpen,
		onApply: (normalized) => emit('apply', normalized),
		onCloseMobile: () => emit('update:mobileOpen', false),
		onReset: () => emit('reset')
	})

// Tracks endpoint_id -> host_id across remote searches so host changes can prune invalid endpoints
const endpointHostMap = new Map<string, string>()

watch(
	() => props.endpoints,
	(endpoints) => {
		for (const endpoint of endpoints ?? []) {
			if (endpoint.endpoint_id && endpoint.host_id) {
				endpointHostMap.set(endpoint.endpoint_id, endpoint.host_id)
			}
		}
	},
	{ immediate: true }
)

const isDraftHealthActive = computed(() => (draft.states?.length ?? 0) > 0)

const hasDraftHealthIncompatible = computed(
	() =>
		draft.adm_status !== undefined ||
		(draft.template_ids?.length ?? 0) > 0 ||
		Boolean(normalizeLabelsJson(draft.labels))
)

const { statusModel, stringModel, optionalStringModel, arrayModel } = useFilterModel(draft)

const selectedNode = stringModel('monitored_by')
const selectedStatus = statusModel()
const selectedStates = arrayModel<ItemHealthFilterState>('states', {
	onChange: (next) => {
		if (next?.length) {
			draft.adm_status = undefined
			draft.template_ids = undefined
			draft.labels = undefined
		}
	}
})
const selectedTypes = arrayModel<ItemType>('types')
const selectedHostIds = arrayModel('host_ids', {
	onChange: (nextHostIds) => {
		if (nextHostIds?.length && draft.endpoint_ids?.length) {
			const selectedHostSet = new Set(nextHostIds)
			const pruned = draft.endpoint_ids.filter((endpointId) => {
				const hostId = endpointHostMap.get(endpointId)
				return hostId === undefined || selectedHostSet.has(hostId)
			})
			draft.endpoint_ids = pruned.length > 0 ? pruned : undefined
		}
		emit('hosts-change', nextHostIds, draft.endpoint_ids)
	}
})
const selectedEndpointIds = arrayModel('endpoint_ids')
const selectedListenerIds = arrayModel('listener_ids')
const selectedTemplateIds = arrayModel('template_ids')
const selectedLabels = optionalStringModel('labels')

function onSearchHosts(query: string) {
	emit('search-hosts', query, draft.host_ids ?? [])
}

function onSearchEndpoints(query: string) {
	emit('search-endpoints', query, draft.host_ids, draft.endpoint_ids ?? [])
}

function onSearchListeners(query: string) {
	emit('search-listeners', query, draft.listener_ids ?? [])
}

function onSearchTemplates(query: string) {
	emit('search-templates', query, draft.template_ids ?? [])
}

defineExpose({
	resetDraft,
	syncFromApplied
})
</script>

<template>
	<AppFilterSidebar
		:desktop-open="props.desktopOpen"
		:mobile-open="props.mobileOpen"
		title="Filters"
		:active-count="props.activeCount"
		@update:desktop-open="emit('update:desktopOpen', $event)"
		@update:mobile-open="emit('update:mobileOpen', $event)"
	>
		<div class="flex flex-col gap-3">
			<p class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
				Monitoring
			</p>

			<AppInputAutocomplete
				v-model="selectedNode"
				label="Cluster Node"
				cache-key="monitored_by"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Nodes"
				:options="props.nodes"
				sub-label-key="cluster_name"
				:loading="props.loadingNodes"
				clearable
			/>

			<AppInputAutocomplete
				v-model="selectedStatus"
				label="Status"
				cache-key="adm_status"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Status"
				:options="ADM_STATUS_OPTIONS"
				:disabled="isDraftHealthActive"
				clearable
			/>

			<AppInputAutocomplete
				v-model="selectedStates"
				label="Collection Health"
				cache-key="states"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Health"
				:options="ITEM_HEALTH_FILTER_OPTIONS"
				multiple
				show-selected-badges
				:disabled="hasDraftHealthIncompatible"
				clearable
			/>

			<p
				v-if="isDraftHealthActive || hasDraftHealthIncompatible"
				data-testid="items-health-filter-hint"
				class="text-[11px] leading-snug text-muted-foreground"
			>
				{{
					isDraftHealthActive
						? 'Clear Collection Health to filter by Status, Templates, or Labels.'
						: 'Clear Status, Templates, or Labels to filter by Collection Health.'
				}}
			</p>
		</div>

		<UiSeparator />

		<div class="flex flex-col gap-3">
			<p class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
				Scope
			</p>

			<AppInputAutocomplete
				v-model="selectedTypes"
				label="Types"
				cache-key="types"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Types"
				:options="props.types"
				multiple
				show-selected-badges
				clearable
			/>

			<AppInputAutocomplete
				v-model="selectedHostIds"
				label="Hosts"
				cache-key="host_ids"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Hosts"
				:options="props.hosts"
				sub-label-key="cluster_name"
				multiple
				remote
				show-selected-badges
				:loading="props.loadingHosts"
				clearable
				@search="onSearchHosts"
			/>

			<AppInputAutocomplete
				v-model="selectedEndpointIds"
				label="Endpoints"
				cache-key="endpoint_ids"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Endpoints"
				:options="props.endpoints"
				sub-label-key="cluster_name"
				multiple
				remote
				show-selected-badges
				:loading="props.loadingEndpoints"
				clearable
				@search="onSearchEndpoints"
			/>

			<AppInputAutocomplete
				v-model="selectedListenerIds"
				label="Listeners"
				cache-key="listener_ids"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Listeners"
				:options="props.listeners"
				sub-label-key="cluster_name"
				multiple
				remote
				show-selected-badges
				:loading="props.loadingListeners"
				clearable
				@search="onSearchListeners"
			/>
		</div>

		<UiSeparator />

		<div class="flex flex-col gap-3">
			<p class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
				Metadata
			</p>

			<AppInputAutocomplete
				v-model="selectedTemplateIds"
				label="Templates"
				cache-key="template_ids"
				label-class="text-xs font-medium text-muted-foreground"
				placeholder="All Templates"
				:options="props.templates"
				sub-label-key="cluster_name"
				multiple
				remote
				show-selected-badges
				:loading="props.loadingTemplates"
				:disabled="isDraftHealthActive"
				clearable
				@search="onSearchTemplates"
			/>

			<div class="flex flex-col gap-1.5">
				<label :for="labelsFieldId" class="text-xs font-medium text-muted-foreground">
					Labels
				</label>
				<AppFilterLabels
					:id="labelsFieldId"
					v-model="selectedLabels"
					placeholder="All Labels"
					:disabled="isDraftHealthActive"
					clearable
					show-selected-badges
				/>
			</div>
		</div>

		<template #footer>
			<div class="flex items-center gap-2">
				<UiButton
					variant="outline"
					size="sm"
					class="flex-1"
					:disabled="!hasAnyFilter"
					@click="onReset"
				>
					Reset
				</UiButton>
				<UiButton size="sm" class="flex-1" :disabled="!hasPendingChanges" @click="onApply">
					Apply
				</UiButton>
			</div>
		</template>
	</AppFilterSidebar>
</template>
