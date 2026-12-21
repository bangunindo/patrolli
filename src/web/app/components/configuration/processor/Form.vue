<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { watchOnce } from '@vueuse/core'
import { useProcessorStore } from '@/stores/processors.store'
import { useAuthStore } from '@/stores/auth.store'
import { FormMode } from '@@/shared/types/app.type'
import { type IProcessorForm } from '@@/shared/types/processor.type'
import { CreateProcessorRequest } from '@@/shared/generated/patrolliAPI.schemas.type'
import { processorHints } from '@/app/services/forms/ui-hints/processor.hints'

import appHelper from '@/app/helpers/app.helper'
import AppInputCluster from '@/components/app/input/AppInputCluster.vue'
import AppInputItem from '@/components/app/input/AppInputItem.vue'
import AppInputProcessor from '@/components/app/input/AppInputProcessor.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'

const emits = defineEmits(['cancel', 'after:submit'])
const props = withDefaults(
	defineProps<{
		showTitle?: boolean
		showCancel?: boolean
		footerFull?: boolean
		formInputItems?: string[]
		formInputProcessors?: string[]
		formInputProcessor?: string[]
		formInputPipeline?: string[]
		itemKey?: any
	}>(),
	{
		showTitle: true,
		showCancel: true,
		footerFull: false
	}
)

const processorStore = useProcessorStore()
const authStore = useAuthStore()

const {
	processorFormMode,
	currentProcessor,
	loading,
	customSubmitHandler,
	lockedCluster,
	hideInputItemsAndProcessors
} = storeToRefs(processorStore)
const { isClusterReadonly } = storeToRefs(authStore)

const dynamicFormRef = ref<InstanceType<typeof DynamicZodForm> | null>(null)
const selectedCluster = ref(appHelper.getDefaultClusterValue())

const form = ref<IProcessorForm>({
	adm_status: 1,
	name: '',
	input_items: (props.formInputItems as string[]) ?? [],
	input_processors:
		((props.formInputProcessors ??
			props.formInputProcessor ??
			props.formInputPipeline) as string[]) ?? [],
	config: {
		type: 'null',
		module: 'null',
		config: undefined
	}
})

const saveOrUpdate = async (validFormData: any) => {
	loading.value.form = true
	let res
	const clusterURLs = [selectedCluster.value]

	if (customSubmitHandler.value) {
		res = await customSubmitHandler.value(validFormData)
		return res
	}

	if (processorFormMode.value === FormMode.ADD) {
		res = await processorStore.createProcessor(validFormData, clusterURLs)
	} else {
		res = await processorStore.updateProcessor(
			currentProcessor.value?.processor_id ??
				(currentProcessor.value as any)?.pipeline_id ??
				'',
			validFormData,
			clusterURLs
		)
	}
	return res
}

const validateMaskAttributes = (masks: unknown): Record<string, string> => {
	const maskIssues: Record<string, string> = {}

	if (!Array.isArray(masks) || masks.length === 0) {
		maskIssues['config.config.masks'] = 'At least one mask rule is required'
		return maskIssues
	}

	const seen = new Set<string>()
	masks.forEach((rule: any, i: number) => {
		const attrKey = typeof rule?.attribute_key === 'string' ? rule.attribute_key : ''
		if (!attrKey.trim()) {
			maskIssues[`config.config.masks.${i}.attribute_key`] = 'Attribute key must not be empty'
		} else {
			const pairKey = `${rule?.table ?? 'record'}::${attrKey}`
			if (seen.has(pairKey)) {
				maskIssues[`config.config.masks.${i}.attribute_key`] =
					'Duplicate attribute key for this table'
			} else {
				seen.add(pairKey)
			}
		}

		if (
			rule?.operation === 'partial' &&
			(typeof rule?.value_regex !== 'string' || !rule.value_regex)
		) {
			maskIssues[`config.config.masks.${i}.value_regex`] = 'Value regex is required'
		}

		if (rule?.preserve_length) {
			if (typeof rule?.mask_with !== 'string' || Array.from(rule.mask_with).length !== 1) {
				maskIssues[`config.config.masks.${i}.mask_with`] =
					'Must be a single character when preserve length is enabled'
			}
			if (
				rule?.length !== undefined &&
				rule?.length !== null &&
				(!Number.isInteger(Number(rule.length)) || Number(rule.length) < 1)
			) {
				maskIssues[`config.config.masks.${i}.length`] =
					'Length must be an integer greater than 0'
			}
		}
	})

	return maskIssues
}

const handleFormSubmit = async (validFormData: any) => {
	loading.value.form = true
	try {
		// Normalize payload according to Zod discriminated union:
		// For module 'null', config property must not be present
		const procType = validFormData.config?.type ?? validFormData.config?.module ?? 'null'

		if (procType === 'transform') {
			const oplCode = validFormData.config?.config?.opl ?? ''
			if (typeof oplCode !== 'string' || !oplCode.trim()) {
				if (dynamicFormRef.value) {
					dynamicFormRef.value.issues = {
						'config.config.opl': 'OPL Program is required'
					}
				}
				loading.value.form = false
				return
			}
		}

		if (procType === 'mask_attributes') {
			const maskIssues = validateMaskAttributes(validFormData.config?.config?.masks)
			if (Object.keys(maskIssues).length > 0) {
				if (dynamicFormRef.value) {
					dynamicFormRef.value.issues = maskIssues
				}
				loading.value.form = false
				return
			}
		}

		const payload: any = {
			adm_status: validFormData.adm_status,
			name: validFormData.name,
			input_items: hideInputItemsAndProcessors.value ? [] : validFormData.input_items,
			input_processors: hideInputItemsAndProcessors.value
				? []
				: (validFormData.input_processors ?? validFormData.input_pipelines),
			config: {
				type: procType,
				module: procType
			}
		}

		if (procType !== 'null' && validFormData.config?.config !== undefined) {
			payload.config.config = validFormData.config.config
		}

		const res = await saveOrUpdate(payload)
		if (res) {
			closeFormModal()
			emits('after:submit')
		} else {
			loading.value.form = false
		}
	} catch {
		loading.value.form = false
	}
}

const transformFormData = (rawData: Record<string, any>) => {
	const procType = rawData?.config?.type ?? rawData?.config?.module
	if (procType === 'transform' && typeof rawData?.config?.config?.opl === 'string') {
		if (!rawData.config.config.opl.trim()) {
			rawData.config.config.opl = ''
		}
	}
	if (procType === 'mask_attributes' && Array.isArray(rawData?.config?.config?.masks)) {
		for (const rule of rawData.config.config.masks) {
			if (
				rule &&
				typeof rule === 'object' &&
				(!rule.preserve_length ||
					rule.length === '' ||
					rule.length === null ||
					rule.length === undefined)
			) {
				delete rule.length
			}
		}
	}
	return rawData
}

const triggerSubmit = () => {
	dynamicFormRef.value?.validateAndSubmit()
}

const closeFormModal = () => {
	loading.value.form = false

	if (props.showCancel) {
		processorStore.toggleProcessorModalForm(false)
	}

	emits('cancel')
}

watchOnce(
	() => props.formInputItems,
	(val) => {
		form.value.input_items = val ?? []
	}
)

watchOnce(
	() => props.formInputProcessors ?? props.formInputProcessor ?? props.formInputPipeline,
	(val) => {
		form.value.input_processors = val ?? []
	}
)

const setDefaultFormEdit = () => {
	if (!currentProcessor.value) return
	const rawConfig = currentProcessor.value?.config as any
	const procType = rawConfig?.type ?? rawConfig?.module ?? 'null'
	form.value.name = currentProcessor.value?.name ?? ''
	form.value.adm_status = Number(currentProcessor.value?.adm_status ?? 1) as 0 | 1
	form.value.input_processors = [
		...(currentProcessor.value?.input_processors ??
			(currentProcessor.value as any)?.input_pipelines ??
			[])
	].noDuplicate()
	form.value.input_items = [...(currentProcessor.value?.input_items ?? [])].noDuplicate()
	form.value.config = rawConfig
		? {
				type: procType,
				module: procType,
				...(rawConfig.config !== undefined
					? { config: JSON.parse(JSON.stringify(rawConfig.config)) }
					: {})
			}
		: { type: 'null', module: 'null', config: undefined }
}

const formHints = computed(() => {
	if (hideInputItemsAndProcessors.value) {
		return {
			...processorHints,
			input_items: { hidden: true },
			input_processors: { hidden: true },
			input_pipelines: { hidden: true }
		}
	}
	return processorHints
})

const isInitializing = ref(true)

onMounted(async () => {
	loading.value.form = false

	const activeClusterURL = appHelper.getDefaultClusterValue()
	selectedCluster.value = lockedCluster.value
		? appHelper.getClusterValue(lockedCluster.value)
		: appHelper.getClusterValue(
				currentProcessor.value?.cluster_name ||
					currentProcessor.value?.cluster_url ||
					activeClusterURL
			)

	if (processorFormMode.value === FormMode.UPDATE) {
		setDefaultFormEdit()
	}

	setTimeout(() => {
		isInitializing.value = false
	}, 0)
})

watch(
	lockedCluster,
	(val) => {
		if (val) {
			selectedCluster.value = appHelper.getClusterValue(val)
		}
	},
	{ immediate: true }
)

watch(
	() => currentProcessor.value,
	() => {
		if (processorFormMode.value === FormMode.UPDATE && currentProcessor.value) {
			setDefaultFormEdit()
		}
	},
	{ deep: true }
)

watch(selectedCluster, (newVal, oldVal) => {
	if (!isInitializing.value && newVal !== oldVal) {
		form.value.input_items = []
		form.value.input_processors = []
	}
})
</script>

<template>
	<div id="processor-form" class="space-y-4">
		<div v-if="showTitle" class="flex flex-row gap-3 items-center pb-2">
			<div
				class="flex flex-row justify-center items-center p-2 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
			>
				<UiIcon name="transit-connection-variant" size="20px" />
			</div>
			<h4 class="text-base font-semibold text-foreground">
				{{ processorFormMode === FormMode.ADD ? 'Create Processor' : 'Edit Processor' }}
			</h4>
		</div>

		<div class="flex flex-col gap-2 max-h-[calc(100vh-325px)] overflow-auto p-1 pb-6">
			<DynamicZodForm
				ref="dynamicFormRef"
				v-model="form"
				:initial-data="processorFormMode === FormMode.UPDATE ? currentProcessor : null"
				:schema="CreateProcessorRequest"
				:hints="formHints"
				:transform="transformFormData"
				:disabled="loading.form"
				:loading="loading.form"
				@submit="handleFormSubmit"
			>
				<template #field:name="{ error, updateModelValue }">
					<div class="flex flex-col gap-2">
						<AppInputText
							v-model="form.name"
							@update:model-value="(val: any) => updateModelValue?.(val)"
							variant="outline"
							placeholder="Name of Processor"
							label="Name"
							label-class="font-semibold"
							required
							:error="error"
						/>
						<AppInputCluster
							v-model="selectedCluster"
							label="Cluster"
							required
							:disabled="
								processorFormMode === FormMode.UPDATE ||
								isClusterReadonly ||
								!!lockedCluster
							"
						/>
					</div>
				</template>

				<template #field:input_items v-if="!hideInputItemsAndProcessors">
					<div class="flex flex-col gap-2">
						<AppInputItem
							v-model="form.input_items"
							show-label
							:cluster-url="selectedCluster"
						/>
					</div>
				</template>

				<template #field:input_processors v-if="!hideInputItemsAndProcessors">
					<div class="flex flex-col gap-2">
						<AppInputProcessor
							v-model="form.input_processors"
							show-label
							:cluster-url="selectedCluster"
						/>
					</div>
				</template>
			</DynamicZodForm>
		</div>

		<div class="flex items-center justify-end gap-2 pt-4">
			<slot name="footer"></slot>
			<UiButton
				v-if="props.showCancel"
				variant="outline"
				size="sm"
				:class="{ 'flex-1 w-full': props.footerFull }"
				:disabled="loading.form"
				type="button"
				@click="closeFormModal"
			>
				Cancel
			</UiButton>
			<UiButton
				size="sm"
				:class="{ 'flex-1 w-full': props.footerFull }"
				:disabled="loading.form"
				type="button"
				@click="triggerSubmit"
			>
				<UiIcon
					v-if="loading.form"
					name="loading"
					class="animate-spin mr-1.5"
					size="14px"
				/>
				Save
			</UiButton>
		</div>
	</div>
</template>
