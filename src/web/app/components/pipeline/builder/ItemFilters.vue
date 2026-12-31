<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed } from 'vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import { Button as UiButton } from '@/components/ui/button'
import { STATUS_FILTER_OPTIONS, type PipelineItemFilter } from '@/composables/usePipelineItemFilter'
import { ITEM_HEALTH_FILTER_OPTIONS } from '@@/shared/constants/items.constant'

const props = defineProps<{
	filter: PipelineItemFilter
	showHosts: boolean
	/** Leaves only the warnings. The filters stay in effect. */
	collapsed?: boolean
}>()

// Refs stay refs in here, so the inputs can write to them.
const {
	hostFilter,
	typeFilter,
	statusFilter,
	healthFilter,
	hostOptions,
	typeOptions,
	healthError,
	unreachableNodeCount,
	searchHostOptions,
	loadHealthMatches
	// eslint-disable-next-line vue/no-setup-props-reactivity-loss
} = props.filter

const hint = computed(() => {
	if (healthFilter.value.length > 0) return 'Clear Collection Health to filter by Status.'
	if (statusFilter.value) return 'Clear Status to filter by Collection Health.'
	return ''
})
</script>

<template>
	<div class="flex flex-col gap-2">
		<div v-if="!collapsed" class="grid grid-cols-2 gap-2">
			<AppInputAutocomplete
				v-if="showHosts"
				v-model="hostFilter"
				:options="hostOptions"
				placeholder="All Hosts"
				empty-text="No hosts found."
				remote
				:debounce-ms="0"
				clearable
				data-testid="filter-host"
				@search="searchHostOptions"
			/>
			<AppInputAutocomplete
				v-model="typeFilter"
				:options="typeOptions"
				placeholder="All Types"
				clearable
				data-testid="filter-type"
			/>
			<AppInputAutocomplete
				v-model="statusFilter"
				:options="STATUS_FILTER_OPTIONS"
				placeholder="All Statuses"
				:disabled="healthFilter.length > 0"
				clearable
				data-testid="filter-status"
			/>
			<AppInputAutocomplete
				v-model="healthFilter"
				:options="ITEM_HEALTH_FILTER_OPTIONS"
				placeholder="All Health"
				:disabled="Boolean(statusFilter)"
				multiple
				:max-visible-tags="1"
				clearable
				data-testid="filter-health"
			/>
		</div>
		<span v-if="hint && !collapsed" class="text-[11px] text-muted-foreground">{{ hint }}</span>
		<span
			v-if="healthError"
			role="alert"
			class="text-[11px] text-destructive flex items-center gap-1"
		>
			Failed to filter by Collection Health.
			<UiButton
				variant="link"
				size="xs"
				class="h-auto p-0 text-[11px]"
				@click="loadHealthMatches"
			>
				Retry
			</UiButton>
		</span>
		<span
			v-else-if="unreachableNodeCount > 0"
			role="alert"
			class="text-[11px] text-amber-700 dark:text-amber-400"
		>
			{{ unreachableNodeCount }} node(s) did not answer, so some items may be missing.
		</span>
	</div>
</template>
