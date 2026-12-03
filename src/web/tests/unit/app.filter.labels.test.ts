// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'

const mountLabelsFilter = (props: Record<string, any> = {}) => {
	return mount(AppFilterLabels, {
		props,
		global: {
			stubs: {
				Teleport: {
					template: '<div><slot /></div>'
				}
			}
		}
	})
}

describe('AppFilterLabels', () => {
	it('renders placeholder when empty', () => {
		const wrapper = mountLabelsFilter()
		expect(wrapper.text()).toContain('All Labels')
		expect(wrapper.find('[aria-label="Clear labels"]').exists()).toBe(false)
	})

	it('displays 1 visible label badge and +N more overflow badge when multiple labels are active', () => {
		const wrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod', region: 'id', tier: 'web' })
		})

		expect(wrapper.text()).toContain('env: prod')
		expect(wrapper.text()).toContain('+2 more')
		expect(wrapper.find('[aria-label="Clear labels"]').exists()).toBe(true)
	})

	it('emits JSON object string when adding key-value pairs and clicking Apply', async () => {
		const wrapper = mountLabelsFilter()

		await wrapper.find('button').trigger('click')
		await nextTick()

		const inputs = wrapper.findAll('input')
		expect(inputs).toHaveLength(2)

		await inputs[0].setValue('env')
		await inputs[1].setValue('prod')

		const addButton = wrapper.findAll('button').find((b) => b.text().includes('Add label'))
		await addButton!.trigger('click')
		await nextTick()

		const updatedInputs = wrapper.findAll('input')
		expect(updatedInputs).toHaveLength(4)
		await updatedInputs[2].setValue('region')
		await updatedInputs[3].setValue('ap-southeast')

		const applyButton = wrapper.findAll('button').find((b) => b.text().trim() === 'Apply')
		await applyButton!.trigger('click')
		await nextTick()

		expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([
			JSON.stringify({ env: 'prod', region: 'ap-southeast' })
		])
	})

	it('emits undefined when clicking Clear labels', async () => {
		const wrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod' })
		})

		await wrapper.find('[aria-label="Clear labels"]').trigger('click')
		await nextTick()

		expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([undefined])
	})

	it('trims key and value whitespace when applying labels', async () => {
		const wrapper = mountLabelsFilter()

		await wrapper.find('button').trigger('click')
		await nextTick()

		const inputs = wrapper.findAll('input')
		await inputs[0].setValue('  env  ')
		await inputs[1].setValue('  prod  ')

		const applyButton = wrapper.findAll('button').find((b) => b.text().trim() === 'Apply')
		await applyButton!.trigger('click')
		await nextTick()

		expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([JSON.stringify({ env: 'prod' })])
	})

	it('warns on duplicate keys while still allowing Apply with last-wins semantics', async () => {
		const wrapper = mountLabelsFilter()

		await wrapper.find('button').trigger('click')
		await nextTick()

		const inputs = wrapper.findAll('input')
		await inputs[0].setValue('env')
		await inputs[1].setValue('staging')

		const addButton = wrapper.findAll('button').find((b) => b.text().includes('Add label'))
		await addButton!.trigger('click')
		await nextTick()

		const updatedInputs = wrapper.findAll('input')
		await updatedInputs[2].setValue(' env ')
		await updatedInputs[3].setValue('prod')
		await nextTick()

		const alert = wrapper.find('[role="alert"]')
		expect(alert.exists()).toBe(true)
		expect(alert.text()).toContain('env')

		const applyButton = wrapper.findAll('button').find((b) => b.text().trim() === 'Apply')
		await applyButton!.trigger('click')
		await nextTick()

		expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([JSON.stringify({ env: 'prod' })])
	})

	it('hides internal popover Clear button when clearable is false or disabled is true', async () => {
		const nonClearable = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod' }),
			clearable: false
		})
		await nonClearable.find('button').trigger('click')
		await nextTick()
		const clearBtnNonClearable = nonClearable
			.findAll('button')
			.find((b) => b.text().trim() === 'Clear')
		expect(clearBtnNonClearable).toBeUndefined()

		const disabledWrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod' }),
			clearable: true,
			disabled: true
		})
		const clearBtnDisabled = disabledWrapper
			.findAll('button')
			.find((b) => b.text().trim() === 'Clear')
		expect(clearBtnDisabled).toBeUndefined()
	})

	it('renders +N more overflow badge outside the popover trigger button', () => {
		const wrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod', region: 'id', tier: 'web' })
		})

		const triggerButton = wrapper.find('button')
		expect(triggerButton.text()).toContain('env: prod')
		expect(triggerButton.text()).not.toContain('+2 more')
		expect(wrapper.text()).toContain('+2 more')
	})

	it('preserves remaining rows cleanly when removing a middle row', async () => {
		const wrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ a: '1', b: '2', c: '3' })
		})

		await wrapper.find('button').trigger('click')
		await nextTick()

		const removeSecondRowBtn = wrapper.find('[aria-label="Remove label row 2"]')
		expect(removeSecondRowBtn.exists()).toBe(true)
		await removeSecondRowBtn.trigger('click')
		await nextTick()

		const applyButton = wrapper.findAll('button').find((b) => b.text().trim() === 'Apply')
		await applyButton!.trigger('click')
		await nextTick()

		expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([
			JSON.stringify({ a: '1', c: '3' })
		])
	})

	it('ignores non-primitive values in modelValue safely', () => {
		const wrapper = mountLabelsFilter({
			modelValue: JSON.stringify({ env: 'prod', nested: { a: 1 }, empty: null })
		})

		expect(wrapper.text()).toContain('env: prod')
		expect(wrapper.text()).not.toContain('[object Object]')
		expect(wrapper.text()).not.toContain('+1 more')
	})
})
