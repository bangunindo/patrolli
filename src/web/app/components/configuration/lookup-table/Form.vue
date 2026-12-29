<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { storeToRefs } from 'pinia'

import appHelper from '@/app/helpers/app.helper'
import { appendCloneSuffix, getFormTitle, isCreateLikeMode } from '@/app/helpers/clone.helper'
import { safeClone } from '@/app/services/forms/path-helper'
import {
	csvDelimiterOptions,
	lookupTableHints
} from '@/app/services/forms/ui-hints/lookup-table.hints'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'
import AppInputCluster from '@/components/app/input/AppInputCluster.vue'
import AppInputListener from '@/components/app/input/AppInputListener.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import { useAuthStore } from '@/stores/auth.store'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { FormMode } from '@@/shared/types/app.type'
import { getLookupTableFormSchema, type ILookupTableForm } from '@@/shared/types/lookup-table.type'

const lookupTableStore = useLookupTableStore()
const { loading, lookupTableFormMode, currentLookupTable } = storeToRefs(lookupTableStore)
const { isClusterReadonly } = storeToRefs(useAuthStore())

const isEditMode = computed(() => lookupTableFormMode.value === FormMode.UPDATE)
const isCloneMode = computed(() => lookupTableFormMode.value === FormMode.CLONE)
const formTitle = computed(() => getFormTitle(lookupTableFormMode.value, 'Lookup Table'))

function getInitialForm(): Record<string, any> {
	const current = currentLookupTable.value
	if (!current) {
		return {
			name: '',
			adm_status: 1,
			labels: {},
			source: { type: 'processor', columns: [{ name: '', value_type: 'string' }] },
			key: { type: 'hash', key_columns: [''] }
		}
	}

	const { name, adm_status, labels, source, key } = safeClone(current)
	return {
		name: isCloneMode.value ? appendCloneSuffix(name) : name,
		adm_status,
		labels: labels ?? {},
		// A BGP listener can only feed one lookup table, so a clone needs another one
		source:
			isCloneMode.value && source.type === 'bgp'
				? { ...source, listener: undefined }
				: source,
		key
	}
}

const dynamicFormRef = ref<InstanceType<typeof DynamicZodForm> | null>(null)
const form = ref(getInitialForm())
const selectedCluster = ref<string | undefined>(
	appHelper.getClusterValue(
		currentLookupTable.value?.cluster_url || appHelper.getDefaultClusterValue()
	)
)

const schema = computed(() => getLookupTableFormSchema(form.value.source?.type))

// Keep a delimiter that was set outside this form selectable
const initialDelimiter = form.value.source?.format?.delimiter
const hints =
	!initialDelimiter || csvDelimiterOptions.some(({ value }) => value === initialDelimiter)
		? lookupTableHints
		: {
				...lookupTableHints,
				'source.format.delimiter': {
					...lookupTableHints['source.format.delimiter'],
					options: [
						...csvDelimiterOptions,
						{ label: initialDelimiter, value: initialDelimiter }
					]
				}
			}

function onClusterChange(cluster?: string) {
	if (cluster === selectedCluster.value) return
	selectedCluster.value = cluster
	// Listener IDs only exist on their own cluster
	if (form.value.source?.type === 'bgp') {
		form.value = { ...form.value, source: { ...form.value.source, listener: undefined } }
	}
}

function closeFormModal() {
	lookupTableStore.toggleLookupTableModalForm(false)
}

let isUnmounted = false
onUnmounted(() => {
	isUnmounted = true
})

async function handleFormSubmit(payload: ILookupTableForm) {
	const clusterURLs = selectedCluster.value ? [selectedCluster.value] : undefined
	try {
		const response = isCreateLikeMode(lookupTableFormMode.value)
			? await lookupTableStore.createLookupTable(payload, clusterURLs)
			: await lookupTableStore.updateLookupTable(
					currentLookupTable.value?.lookup_table_id ?? '',
					payload,
					clusterURLs
				)
		// After leaving the page, the open modal may belong to another form
		if (response && !isUnmounted) closeFormModal()
	} catch {
		// The HTTP layer already shows the error; the modal stays open to correct it
	}
}
</script>

<template>
	<div class="flex flex-col flex-1 min-h-0 gap-4">
		<div class="flex flex-row gap-3 items-center pb-2 shrink-0">
			<div
				class="flex flex-row justify-center items-center p-2 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
			>
				<UiIcon name="table-search" size="20px" />
			</div>
			<UiDialogTitle class="text-base font-semibold text-foreground">
				{{ formTitle }}
			</UiDialogTitle>
		</div>

		<div class="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto p-1">
			<DynamicZodForm
				ref="dynamicFormRef"
				v-model="form"
				:schema="schema"
				:hints="hints"
				:loading="loading.form"
				@submit="handleFormSubmit"
			>
				<template #field:name="{ modelValue, error, updateModelValue }">
					<div class="flex flex-col gap-2">
						<AppInputText
							type="text"
							:model-value="modelValue"
							variant="outline"
							placeholder="Name of lookup table"
							label-class="font-semibold"
							label="Name"
							required
							:error="error"
							@update:model-value="updateModelValue"
						/>
						<AppInputCluster
							:model-value="selectedCluster"
							label="Cluster"
							required
							:disabled="isEditMode || isClusterReadonly"
							@update:model-value="onClusterChange"
						/>
					</div>
				</template>

				<template #field:source.listener="{ modelValue, error, updateModelValue }">
					<AppInputListener
						:model-value="modelValue"
						label="BGP Listener"
						show-label
						required
						:multiple="false"
						:types="['bgp']"
						:cluster-url="selectedCluster"
						:error="error"
						@update:model-value="updateModelValue"
					/>
				</template>
			</DynamicZodForm>
		</div>

		<div class="flex items-center justify-end gap-2 pt-2 shrink-0">
			<UiButton
				variant="outline"
				size="sm"
				type="button"
				:disabled="loading.form"
				@click="closeFormModal"
			>
				Cancel
			</UiButton>
			<UiButton
				size="sm"
				type="button"
				:disabled="loading.form"
				@click="dynamicFormRef?.validateAndSubmit()"
			>
				<UiIcon
					v-if="loading.form"
					name="loading"
					class="animate-spin mr-1.5"
					size="14px"
				/>
				{{ isCloneMode ? 'Save Clone' : 'Save' }}
			</UiButton>
		</div>
	</div>
</template>
