<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
const props = withDefaults(
	defineProps<{
		selectedCount: number
		totalCount?: number
		showSelectAll?: boolean
		scopeLabel: string
		loading?: boolean
		singularLabel?: string
		pluralLabel?: string
		testId?: string
		showUpdateStatus?: boolean
	}>(),
	{
		totalCount: 0,
		showSelectAll: false,
		loading: false,
		singularLabel: 'item',
		pluralLabel: 'items',
		testId: 'bulk-action-bar',
		showUpdateStatus: true
	}
)

const emit = defineEmits<{
	'select-all': []
	'unselect-all': []
	'update-status': []
	delete: []
}>()
</script>

<template>
	<div
		:data-testid="props.testId"
		class="w-full shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80"
	>
		<div class="text-sm font-semibold text-sky-700 dark:text-sky-300">
			{{ props.selectedCount }}
			{{ props.selectedCount === 1 ? props.singularLabel : props.pluralLabel }} selected ·
			{{ props.scopeLabel }}
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<UiButton
				v-if="props.showSelectAll && props.totalCount > 0"
				variant="outline"
				size="sm"
				type="button"
				:disabled="props.loading"
				class="h-8 bg-white/80 border-sky-500 text-sky-600 hover:bg-sky-100/60 hover:text-sky-700 dark:bg-sky-950/40 dark:border-sky-500 dark:text-sky-300 dark:hover:bg-sky-900/50"
				@click="emit('select-all')"
			>
				Select all ({{ props.totalCount }})
			</UiButton>

			<UiButton
				variant="outline"
				size="sm"
				type="button"
				:disabled="props.loading"
				class="h-8 bg-slate-100/80 border-slate-400 text-slate-700 hover:bg-slate-200/80 dark:bg-slate-800/60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
				@click="emit('unselect-all')"
			>
				Unselect all
			</UiButton>

			<slot name="extra-actions" />

			<UiButton
				v-if="props.showUpdateStatus"
				variant="outline"
				size="sm"
				type="button"
				:disabled="props.loading"
				class="h-8 bg-white/80 border-sky-500 text-sky-600 hover:bg-sky-100/60 hover:text-sky-700 dark:bg-sky-950/40 dark:border-sky-500 dark:text-sky-300 dark:hover:bg-sky-900/50"
				@click="emit('update-status')"
			>
				Update status
			</UiButton>

			<UiButton
				variant="outline"
				size="sm"
				type="button"
				:disabled="props.loading"
				class="h-8 bg-rose-200/60 border-rose-500 text-rose-700 hover:bg-rose-200 hover:text-rose-800 dark:bg-rose-950/60 dark:border-rose-600 dark:text-rose-300 dark:hover:bg-rose-950"
				@click="emit('delete')"
			>
				Delete
			</UiButton>
		</div>
	</div>
</template>
