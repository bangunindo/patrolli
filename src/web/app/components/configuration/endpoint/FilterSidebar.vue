<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script lang="ts">
import type { EndpointType } from '@@/shared/types/endpoint.type'

export interface EndpointSidebarFilterValue {
	adm_status?: number
	types?: EndpointType[]
	host_ids?: string[]
}
</script>

<script setup lang="ts">
import {
	areStringArraysEqual,
	normalizeAdmStatus,
	normalizeStringArray
} from '@/app/helpers/filter.helper'
import AppFilterSidebar from '@/components/app/AppFilterSidebar.vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import UiButton from '@/components/ui/button/Button.vue'
import { useFilterModel } from '@/composables/useFilterModel'
import { useFilterSidebarDraft } from '@/composables/useFilterSidebarDraft'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import type { IHostSelect } from '@@/shared/types/host.type'

const props = withDefaults(
	defineProps<{
		desktopOpen?: boolean
		mobileOpen?: boolean
		appliedFilters: EndpointSidebarFilterValue
		activeCount?: number
		types: Array<{ label: string; value: EndpointType }>
		hosts: IHostSelect[]
		loadingHosts?: boolean
	}>(),
	{
		desktopOpen: true,
		mobileOpen: false,
		activeCount: 0,
		loadingHosts: false
	}
)

const emit = defineEmits<{
	'update:desktopOpen': [value: boolean]
	'update:mobileOpen': [value: boolean]
	apply: [value: EndpointSidebarFilterValue]
	reset: []
	'search-hosts': [query: string, selectedIds: string[]]
}>()

function createEmptyFilter(): EndpointSidebarFilterValue {
	return {
		adm_status: undefined,
		types: undefined,
		host_ids: undefined
	}
}

function normalizeFilter(value: EndpointSidebarFilterValue): EndpointSidebarFilterValue {
	return {
		adm_status: normalizeAdmStatus(value.adm_status),
		types: normalizeStringArray(value.types),
		host_ids: normalizeStringArray(value.host_ids)
	}
}

function hasFilterValues(value: EndpointSidebarFilterValue): boolean {
	const normalized = normalizeFilter(value)
	return Boolean(
		normalized.adm_status !== undefined ||
		normalized.types?.length ||
		normalized.host_ids?.length
	)
}

function isFilterEqual(a: EndpointSidebarFilterValue, b: EndpointSidebarFilterValue): boolean {
	return (
		a.adm_status === b.adm_status &&
		areStringArraysEqual(a.types, b.types) &&
		areStringArraysEqual(a.host_ids, b.host_ids)
	)
}

const { draft, hasPendingChanges, hasAnyFilter, syncFromApplied, resetDraft, onApply, onReset } =
	useFilterSidebarDraft<EndpointSidebarFilterValue>({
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

const { statusModel, arrayModel } = useFilterModel(draft)

const selectedStatus = statusModel()
const selectedTypes = arrayModel<EndpointType>('types')
const selectedHostIds = arrayModel('host_ids')

function onSearchHosts(query: string) {
	emit('search-hosts', query, draft.host_ids ?? [])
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
			v-model="selectedStatus"
			label="Status"
			cache-key="adm_status"
			label-class="text-xs font-medium text-muted-foreground"
			placeholder="All Status"
			:options="ADM_STATUS_OPTIONS"
			clearable
		/>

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
