// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineComponent, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { z } from 'zod'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'
import PrimitiveUnionControl from '@/components/app/dynamic-zod-form/renderers/PrimitiveUnionControl.vue'

describe('PrimitiveUnionControl', () => {
	const schema = z.object({
		value: z.union([z.string(), z.int(), z.number(), z.null()])
	})

	const stubs = {
		AppInputSelect: {
			name: 'AppInputSelect',
			props: ['modelValue', 'options', 'disabled'],
			emits: ['update:modelValue'],
			template:
				'<select data-testid="prim-type" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="opt in options" :key="opt.value" :value="opt.value">{{ opt.label }}</option></select>'
		},
		AppInputText: {
			name: 'AppInputText',
			props: ['modelValue', 'placeholder', 'type', 'step', 'disabled'],
			emits: ['update:modelValue'],
			template:
				'<input data-testid="prim-input" :type="type || \'text\'" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
		},
		AppInputError: {
			props: ['error'],
			template: '<span data-testid="prim-error">{{ error }}</span>'
		},
		UiSwitch: {
			name: 'UiSwitch',
			props: ['checked', 'disabled'],
			emits: ['update:checked'],
			template:
				'<input data-testid="prim-switch" type="checkbox" :checked="checked" @change="$emit(\'update:checked\', $event.target.checked)" />'
		},
		UiIcon: true
	}

	const mountForm = (initialValue: unknown, emptyPolicy?: 'empty-string') => {
		const Host = defineComponent({
			components: { DynamicZodForm },
			setup() {
				const model = ref<Record<string, any>>({ value: initialValue })
				const formRef = ref<InstanceType<typeof DynamicZodForm> | null>(null)
				const hints = emptyPolicy ? { value: { emptyPolicy } } : {}
				return { model, formRef, schema, hints }
			},
			template:
				'<DynamicZodForm ref="formRef" v-model="model" :schema="schema" :hints="hints" />'
		})

		return mount(Host, { global: { stubs } })
	}

	it('preserves string "null" as string and switches to literal null when Null type is selected', async () => {
		const wrapper = mountForm('initial', 'empty-string')
		await flushPromises()

		const control = wrapper.findComponent(PrimitiveUnionControl)
		expect(control.exists()).toBe(true)

		await control.find('[data-testid="prim-input"]').setValue('null')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBe('null')

		await control.find('[data-testid="prim-type"]').setValue('null')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBeNull()
		expect(control.find('[data-testid="prim-input"]').exists()).toBe(false)
	})

	it('handles number input including decimals and clears to undefined on empty input so Zod validation fails', async () => {
		const wrapper = mountForm('initial', 'empty-string')
		await flushPromises()

		const control = wrapper.findComponent(PrimitiveUnionControl)
		await control.find('[data-testid="prim-type"]').setValue('number')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBe(0)

		await control.find('[data-testid="prim-input"]').setValue('2.5')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBe(2.5)

		// Clearing number input must emit undefined and stay in number mode instead of leaving stale 2.5 or 0
		await control.find('[data-testid="prim-input"]').setValue('')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBeUndefined()
		expect((control.find('[data-testid="prim-type"]').element as HTMLSelectElement).value).toBe(
			'number'
		)

		const formWrapper = wrapper.findComponent(DynamicZodForm)
		await (formWrapper.vm as any).validateAndSubmit()
		await flushPromises()
		expect(formWrapper.emitted('error')).toBeTruthy()
		expect(formWrapper.emitted('submit')).toBeUndefined()
	})

	it('clears model to undefined on non-finite number input and fails submission', async () => {
		const wrapper = mountForm(2.5, 'empty-string')
		await flushPromises()

		const control = wrapper.findComponent(PrimitiveUnionControl)
		await control.find('[data-testid="prim-input"]').setValue('1e500')
		await flushPromises()

		expect((wrapper.vm as any).model.value).toBeUndefined()
		expect((control.find('[data-testid="prim-type"]').element as HTMLSelectElement).value).toBe(
			'number'
		)

		const formWrapper = wrapper.findComponent(DynamicZodForm)
		await (formWrapper.vm as any).validateAndSubmit()
		await flushPromises()
		expect(formWrapper.emitted('error')).toBeTruthy()
		expect(formWrapper.emitted('submit')).toBeUndefined()
	})

	it('supports boolean scalar type selection and toggling', async () => {
		const boolSchema = z.object({
			value: z.union([z.string(), z.boolean(), z.null()])
		})

		const Host = defineComponent({
			components: { DynamicZodForm },
			setup() {
				const model = ref<Record<string, any>>({ value: 'text' })
				return { model, schema: boolSchema }
			},
			template: '<DynamicZodForm v-model="model" :schema="schema" />'
		})

		const wrapper = mount(Host, { global: { stubs } })
		await flushPromises()

		const control = wrapper.findComponent(PrimitiveUnionControl)
		await control.find('[data-testid="prim-type"]').setValue('boolean')
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBe(false)

		await control.find('[data-testid="prim-switch"]').setValue(true)
		await flushPromises()
		expect((wrapper.vm as any).model.value).toBe(true)
	})

	it('resets numberInputText and activeType when model is externally reset to undefined', async () => {
		const wrapper = mountForm(2.5, 'empty-string')
		await flushPromises()

		const control = wrapper.findComponent(PrimitiveUnionControl)
		expect((control.find('[data-testid="prim-type"]').element as HTMLSelectElement).value).toBe(
			'number'
		)
		expect((control.find('[data-testid="prim-input"]').element as HTMLInputElement).value).toBe(
			'2.5'
		)
		;(wrapper.vm as any).model = { value: undefined }
		await flushPromises()

		expect((control.find('[data-testid="prim-type"]').element as HTMLSelectElement).value).toBe(
			'string'
		)
		expect((control.find('[data-testid="prim-input"]').element as HTMLInputElement).value).toBe(
			''
		)
	})
})
