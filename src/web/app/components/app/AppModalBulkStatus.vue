<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import type { TAdmStatus } from '@@/shared/types/api.type'
import { computed, ref, watch } from 'vue'

export interface IBulkStatusOption {
	value: TAdmStatus
	label: string
	description: string
	dotClass: string
}

const props = withDefaults(
	defineProps<{
		showModal: boolean
		selectedCount: number
		loading?: boolean
		progressText?: string
		title?: string
		singularLabel?: string
		pluralLabel?: string
		radioName?: string
		options?: IBulkStatusOption[]
	}>(),
	{
		loading: false,
		progressText: '',
		title: 'Update Status',
		singularLabel: 'item',
		pluralLabel: 'items',
		radioName: 'bulk_status',
		options: undefined
	}
)

const emit = defineEmits<{
	dismiss: []
	confirm: [status: TAdmStatus]
}>()

const targetStatus = ref<TAdmStatus>(1)

const statusOptions = computed<IBulkStatusOption[]>(() => {
	if (props.options && props.options.length > 0) {
		return props.options
	}
	return [
		{
			value: 1,
			label: 'Active',
			description: `Enable selected ${props.pluralLabel}`,
			dotClass: 'bg-emerald-500'
		},
		{
			value: 0,
			label: 'Inactive',
			description: `Disable selected ${props.pluralLabel}`,
			dotClass: 'bg-rose-500'
		}
	]
})

watch(
	() => props.showModal,
	(isOpen) => {
		if (isOpen) {
			targetStatus.value = 1
		}
	}
)

const preventDismissWhileLoading = (event: Event) => {
	if (props.loading) {
		event.preventDefault()
	}
}
</script>

<template>
	<UiDialog
		:open="showModal"
		@update:open="(val: boolean) => !val && !loading && emit('dismiss')"
	>
		<UiDialogContent
			class="max-w-md p-6 flex flex-col gap-4"
			@escape-key-down="preventDismissWhileLoading"
			@pointer-down-outside="preventDismissWhileLoading"
			@interact-outside="preventDismissWhileLoading"
		>
			<UiDialogHeader>
				<UiDialogTitle class="text-lg font-semibold text-foreground">
					{{ title }}
				</UiDialogTitle>
				<UiDialogDescription class="text-sm text-muted-foreground">
					Select the new status for {{ selectedCount }} selected
					{{ selectedCount === 1 ? singularLabel : pluralLabel }}.
				</UiDialogDescription>
			</UiDialogHeader>

			<div class="flex flex-col gap-2.5 py-1">
				<label
					v-for="option in statusOptions"
					:key="option.value"
					class="flex items-center gap-3 p-3.5 rounded-lg border transition-colors"
					:class="[
						loading
							? 'cursor-not-allowed opacity-60 pointer-events-none'
							: 'cursor-pointer',
						targetStatus === option.value
							? 'border-primary bg-primary/5'
							: 'border-border hover:bg-muted/40'
					]"
				>
					<input
						v-model="targetStatus"
						type="radio"
						:name="radioName"
						:value="option.value"
						:disabled="loading"
						class="text-primary focus:ring-primary"
					/>
					<span class="w-2.5 h-2.5 rounded-full shrink-0" :class="option.dotClass" />
					<div class="flex flex-col">
						<span class="text-sm font-medium text-foreground">{{ option.label }}</span>
						<span class="text-xs text-muted-foreground">
							{{ option.description }}
						</span>
					</div>
				</label>
			</div>

			<UiDialogFooter class="flex flex-row gap-2 justify-end pt-3 border-t">
				<UiButton
					variant="outline"
					size="sm"
					type="button"
					:disabled="loading"
					@click="emit('dismiss')"
				>
					Cancel
				</UiButton>
				<UiButton
					size="sm"
					type="button"
					:disabled="loading"
					@click="emit('confirm', targetStatus)"
				>
					<UiIcon v-if="loading" name="loading" class="w-4 h-4 mr-2 animate-spin" />
					{{ loading && progressText ? progressText : 'Update Status' }}
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
