<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script lang="ts">
import type { ListenerType } from '@@/shared/types/listener.type'

export interface ListenerSidebarFilterValue {
	adm_status?: number
	types?: ListenerType[]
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
import { useFilterModel } from '@/composables/useFilterModel'
import { useFilterSidebarDraft } from '@/composables/useFilterSidebarDraft'
import { ADM_STATUS_OPTIONS } from '@@/shared/constants/app.constant'
import { useId } from 'vue'

const props = withDefaults(
	defineProps<{
		desktopOpen?: boolean
		mobileOpen?: boolean
		appliedFilters: ListenerSidebarFilterValue
		activeCount?: number
		types: Array<{ label: string; value: ListenerType }>
	}>(),
	{
		desktopOpen: true,
		mobileOpen: false,
		activeCount: 0
	}
)

const emit = defineEmits<{
	'update:desktopOpen': [value: boolean]
	'update:mobileOpen': [value: boolean]
	apply: [value: ListenerSidebarFilterValue]
	reset: []
}>()

const labelsFieldId = useId()

function createEmptyFilter(): ListenerSidebarFilterValue {
	return {
		adm_status: undefined,
		types: undefined,
		labels: undefined
	}
}

function normalizeFilter(value: ListenerSidebarFilterValue): ListenerSidebarFilterValue {
	return {
		adm_status: normalizeAdmStatus(value.adm_status),
		types: normalizeStringArray(value.types),
		labels: normalizeLabelsJson(value.labels)
	}
}

function hasFilterValues(value: ListenerSidebarFilterValue): boolean {
	const normalized = normalizeFilter(value)
	return Boolean(
		normalized.adm_status !== undefined || normalized.types?.length || normalized.labels
	)
}

function isFilterEqual(a: ListenerSidebarFilterValue, b: ListenerSidebarFilterValue): boolean {
	return (
		a.adm_status === b.adm_status &&
		areStringArraysEqual(a.types, b.types) &&
		areLabelsJsonEqual(a.labels, b.labels)
	)
}

const { draft, hasPendingChanges, hasAnyFilter, syncFromApplied, resetDraft, onApply, onReset } =
	useFilterSidebarDraft<ListenerSidebarFilterValue>({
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

const { statusModel, optionalStringModel, arrayModel } = useFilterModel(draft)

const selectedStatus = statusModel()
const selectedTypes = arrayModel<ListenerType>('types')
const selectedLabels = optionalStringModel('labels')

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
