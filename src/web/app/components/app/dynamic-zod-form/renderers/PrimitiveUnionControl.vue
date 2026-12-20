<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FieldDescriptor, PrimitiveScalarType } from '@@/shared/types/dynamic-form.type'
import AppInputError from '@/components/app/input/AppInputError.vue'
import AppInputSelect from '@/components/app/input/AppInputSelect.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import CustomSlotRenderer from './CustomSlotRenderer.vue'
import { useDynamicField } from '../useDynamicField'

const TYPE_LABELS: Record<PrimitiveScalarType, string> = {
	string: 'String',
	number: 'Number',
	boolean: 'Boolean',
	null: 'Null'
}

const props = defineProps<{
	descriptor: FieldDescriptor
	path: string
}>()

const { value, setValue, error, hint, label, required, disabled, customSlot, slotProps } =
	useDynamicField(props)

const availableTypes = computed<PrimitiveScalarType[]>(() => {
	const types = props.descriptor.primitiveUnionTypes
	return types && types.length > 0 ? types : ['string', 'number', 'null']
})

const typeOptions = computed(() =>
	availableTypes.value.map((t) => ({
		label: TYPE_LABELS[t],
		value: t
	}))
)

const inferType = (val: unknown): PrimitiveScalarType => {
	if (val === null && availableTypes.value.includes('null')) return 'null'
	if (typeof val === 'number' && availableTypes.value.includes('number')) return 'number'
	if (typeof val === 'boolean' && availableTypes.value.includes('boolean')) return 'boolean'
	if (typeof val === 'string' && availableTypes.value.includes('string')) return 'string'
	return availableTypes.value[0] ?? 'string'
}

const activeType = ref<PrimitiveScalarType>(inferType(value.value))
const numberInputText = ref<string>(typeof value.value === 'number' ? String(value.value) : '')
let isLocalUndefinedUpdate = false

watch(
	() => value.value,
	(val) => {
		if (val === undefined) {
			if (isLocalUndefinedUpdate) {
				isLocalUndefinedUpdate = false
				return
			}
			numberInputText.value = ''
			activeType.value = availableTypes.value[0] ?? 'string'
			return
		}
		isLocalUndefinedUpdate = false
		const inferred = inferType(val)
		if (inferred !== activeType.value) {
			activeType.value = inferred
		}
		if (
			typeof val === 'number' &&
			(numberInputText.value.trim() === '' || Number(numberInputText.value) !== val)
		) {
			numberInputText.value = String(val)
		}
	}
)

const onTypeChange = (nextType: PrimitiveScalarType) => {
	if (disabled.value || !nextType || nextType === activeType.value) return
	isLocalUndefinedUpdate = false
	activeType.value = nextType
	if (nextType === 'null') {
		setValue(null)
	} else if (nextType === 'number') {
		numberInputText.value = '0'
		setValue(0)
	} else if (nextType === 'boolean') {
		setValue(false)
	} else {
		const def = hint.value.defaultValue ?? props.descriptor.defaultValue
		setValue(typeof def === 'string' ? def : '')
	}
}

const stringDisplayValue = computed(() => {
	return typeof value.value === 'string' ? value.value : ''
})

const onStringInput = (val: string | number) => {
	setValue(String(val))
}

const onNumberInput = (val: string | number) => {
	numberInputText.value = String(val)
	const str = String(val).trim()
	if (str === '') {
		isLocalUndefinedUpdate = value.value !== undefined
		setValue(undefined)
		return
	}
	const parsed = Number(str)
	if (Number.isFinite(parsed)) {
		isLocalUndefinedUpdate = false
		setValue(parsed)
	} else {
		isLocalUndefinedUpdate = value.value !== undefined
		setValue(undefined)
	}
}

const onBooleanToggle = (checked: boolean) => {
	setValue(Boolean(checked))
}
</script>

<template>
	<div :data-invalid="!!error" :class="{ 'has-error': !!error, contents: !!customSlot }">
		<CustomSlotRenderer v-if="customSlot" :render-fn="customSlot" :slot-props="slotProps" />

		<div v-else class="flex flex-col gap-1.5 p-1">
			<label class="font-semibold block text-sm text-foreground">
				{{ label }}
				<span v-if="required" class="text-destructive">*</span>
			</label>

			<div class="flex items-start gap-2">
				<div class="w-28 shrink-0">
					<AppInputSelect
						:model-value="activeType"
						:options="typeOptions"
						:disabled="disabled"
						@update:model-value="onTypeChange"
					/>
				</div>

				<div class="flex-1 min-w-0">
					<AppInputText
						v-if="activeType === 'string'"
						:model-value="stringDisplayValue"
						:placeholder="
							hint.placeholder || descriptor.placeholder || `Enter ${label}`
						"
						:disabled="disabled"
						@update:model-value="onStringInput"
					/>

					<AppInputText
						v-else-if="activeType === 'number'"
						type="number"
						step="any"
						:model-value="numberInputText"
						:placeholder="hint.placeholder || 'Enter number'"
						:disabled="disabled"
						@update:model-value="onNumberInput"
					/>

					<div
						v-else-if="activeType === 'boolean'"
						class="flex items-center gap-2 h-9 px-2"
					>
						<UiSwitch
							:checked="Boolean(value)"
							:disabled="disabled"
							@update:checked="onBooleanToggle"
						/>
						<span class="text-sm text-muted-foreground">
							{{ value ? 'True' : 'False' }}
						</span>
					</div>

					<div
						v-else
						class="flex items-center h-9 px-3 rounded-md border border-border bg-muted/50 text-xs font-mono text-muted-foreground"
					>
						null
					</div>
				</div>
			</div>

			<AppInputError :error="error" />
		</div>
	</div>
</template>
