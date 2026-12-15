<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script lang="ts">
export interface HostSidebarFilterValue {
	monitored_by?: string
	adm_status?: number
	labels?: string
	template_ids?: string[]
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
import { useFilterModel } from '@/composables/useFilterModel'
import { useFilterSidebarDraft } from '@/composables/useFilterSidebarDraft'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import type { IClusterNodeSelect } from '@@/shared/types/cluster.type'
import type { ITemplateSelect } from '@@/shared/types/template.type'
import { useId } from 'vue'

const props = withDefaults(
	defineProps<{
		desktopOpen?: boolean
		mobileOpen?: boolean
		appliedFilters: HostSidebarFilterValue
		activeCount?: number
		nodes: IClusterNodeSelect[]
		templates: ITemplateSelect[]
		loadingNodes?: boolean
		loadingTemplates?: boolean
	}>(),
	{
		desktopOpen: true,
		mobileOpen: false,
		activeCount: 0,
		loadingNodes: false,
		loadingTemplates: false
	}
)

const emit = defineEmits<{
	'update:desktopOpen': [value: boolean]
	'update:mobileOpen': [value: boolean]
	apply: [value: HostSidebarFilterValue]
	reset: []
	'search-templates': [query: string, selectedIds: string[]]
}>()

const labelsFieldId = useId()

function createEmptyFilter(): HostSidebarFilterValue {
	return {
		monitored_by: undefined,
		adm_status: undefined,
		labels: undefined,
		template_ids: undefined
	}
}

function normalizeFilter(value: HostSidebarFilterValue): HostSidebarFilterValue {
	return {
		monitored_by: value.monitored_by?.trim() || undefined,
		adm_status: normalizeAdmStatus(value.adm_status),
		labels: normalizeLabelsJson(value.labels),
		template_ids: normalizeStringArray(value.template_ids)
	}
}

function hasFilterValues(value: HostSidebarFilterValue): boolean {
	const normalized = normalizeFilter(value)
	return Boolean(
		normalized.monitored_by ||
		normalized.adm_status !== undefined ||
		normalized.labels ||
		normalized.template_ids?.length
	)
}

function isFilterEqual(a: HostSidebarFilterValue, b: HostSidebarFilterValue): boolean {
	return (
		a.monitored_by === b.monitored_by &&
		a.adm_status === b.adm_status &&
		areLabelsJsonEqual(a.labels, b.labels) &&
		areStringArraysEqual(a.template_ids, b.template_ids)
	)
}

const { draft, hasPendingChanges, hasAnyFilter, syncFromApplied, resetDraft, onApply, onReset } =
	useFilterSidebarDraft<HostSidebarFilterValue>({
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

const { statusModel, stringModel, optionalStringModel, arrayModel } = useFilterModel(draft)

const selectedNode = stringModel('monitored_by')
const selectedStatus = statusModel()
const selectedLabels = optionalStringModel('labels')
const selectedTemplateIds = arrayModel('template_ids')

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
			clearable
		/>

		<div class="flex flex-col gap-1.5">
			<label :for="labelsFieldId" class="text-xs font-medium text-muted-foreground">
				Labels
			</label>
			<AppFilterLabels
				:id="labelsFieldId"
				v-model="selectedLabels"
				placeholder="All Labels"
				clearable
				show-selected-badges
			/>
		</div>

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
			clearable
			@search="onSearchTemplates"
		/>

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
