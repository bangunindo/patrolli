// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import templatesApi from '@/app/api/templates.api'
import TemplateModalForm from '@/components/configuration/templates/ModalForm.vue'
import { useAppStore } from '@/stores/app.store'
import { useTemplatesStore } from '@/stores/templates.store'
import { FormMode } from '@@/shared/types/app.type'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'

vi.mock('@/app/api/templates.api', () => ({
	default: {
		getTemplates: vi.fn().mockResolvedValue({
			success: true,
			data: { templates: [], total: 0 }
		}),
		createTemplate: vi.fn(),
		updateTemplate: vi.fn(),
		deleteTemplate: vi.fn(),
		getTemplateById: vi.fn(),
		linkTemplate: vi.fn(),
		unlinkTemplate: vi.fn()
	}
}))

describe('Template ModalForm DynamicZodForm Integration', () => {
	const commonStubs = {
		'b-modal': {
			template: '<div><slot/></div>'
		},
		'b-modal-header': {
			template: '<div><slot/></div>'
		},
		'b-modal-body': {
			template: '<div><slot/></div>'
		},
		'b-modal-footer': {
			template: '<div><slot/></div>'
		},
		'b-icon': true,
		'b-heading': { template: '<div><slot/></div>' },
		'b-flex': { template: '<div><slot/></div>' },
		'b-flex-item': { template: '<div><slot/></div>' },
		'b-button': {
			template: '<button type="button"><slot/></button>'
		},
		'b-alert': true,
		AppInputCluster: true,
		AppInputSelect: true,
		AppInputText: true,
		AppInputLabel: true,
		ModalUnlinkTemplate: true
	}

	it('should render TemplateModalForm with DynamicZodForm in ADD mode', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useTemplatesStore()
		store.templateFormMode = FormMode.ADD
		store.templateModalShow = true

		const wrapper = mount(TemplateModalForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()

		const dynamicZodForm = wrapper.findComponent(DynamicZodForm)
		expect(dynamicZodForm.exists()).toBe(true)

		const vm = wrapper.vm as any
		expect(vm.form.name).toBe('')
		expect(wrapper.text()).toContain('Create Template')
		expect(wrapper.text()).not.toContain('No applicable renderer found')
	})

	it('should validate and call createTemplate when submitting valid template form', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const appStore = useAppStore()
		appStore.setAvailableClusters([
			{ alias: 'patrolli', name: 'patrolli', label: 'patrolli', value: '/patrolli' }
		])
		const store = useTemplatesStore()
		store.templateFormMode = FormMode.ADD
		store.templateModalShow = true

		let submittedPayload: any = null
		store.createTemplate = vi.fn().mockImplementation((payload, clusters) => {
			submittedPayload = { payload, clusters }
			return Promise.resolve({ success: true, data: { template_id: 'new-tmpl-uuid' } })
		})
		store.fetchTemplates = vi.fn().mockResolvedValue({})

		const wrapper = mount(TemplateModalForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()
		const vm = wrapper.vm as any

		vm.form.name = 'Linux Server Base'
		vm.form.labels = JSON.stringify({ env: 'production', tier: 'frontend' })
		await flushPromises()

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.createTemplate).toHaveBeenCalled()
		expect(submittedPayload.payload.name).toBe('Linux Server Base')
		expect(submittedPayload.payload.labels).toEqual({ env: 'production', tier: 'frontend' })
	})

	it('should render TemplateModalForm in UPDATE mode and initialize data', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useTemplatesStore()
		store.templateFormMode = FormMode.UPDATE
		store.templateModalShow = true
		store.currentTemplate = {
			template_id: 'tmpl-edit-uuid',
			name: 'Existing Template',
			labels: { role: 'worker' },
			links_to_templates: [{ template_id: 'link-1', name: 'Base Template' }]
		} as any

		const wrapper = mount(TemplateModalForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()
		const vm = wrapper.vm as any

		expect(vm.form.name).toBe('Existing Template')
		expect(vm.formTemplate.template_ids).toEqual(['link-1'])
		expect(wrapper.text()).toContain('Edit Template')
	})

	it('fetches available templates only once when initializing CLONE mode on a non-default cluster', async () => {
		vi.mocked(templatesApi.getTemplates).mockClear()

		const pinia = createPinia()
		setActivePinia(pinia)
		const appStore = useAppStore()
		appStore.setAvailableClusters([
			{ alias: 'c1', name: 'c1', label: 'c1', value: 'http://cluster-default' },
			{ alias: 'c2', name: 'c2', label: 'c2', value: 'http://cluster-secondary' }
		])
		const store = useTemplatesStore()
		store.templateFormMode = FormMode.CLONE
		store.templateModalShow = true
		store.currentTemplate = {
			template_id: 'tmpl-clone-uuid',
			name: 'Source Template',
			cluster_url: 'http://cluster-secondary',
			labels: { env: 'prod' },
			links_to_templates: [{ template_id: 'link-1', name: 'Base Template' }]
		} as any

		const wrapper = mount(TemplateModalForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()
		await nextTick()

		const vm = wrapper.vm as any
		expect(vm.form.name).toBe('Source Template - CLONE')
		expect(vm.formTemplate.template_ids).toEqual(['link-1'])
		expect(templatesApi.getTemplates).toHaveBeenCalledTimes(1)

		// User changing cluster after initialization should reset template_ids and refetch
		vm.selectedCluster = 'http://cluster-default'
		await flushPromises()
		await nextTick()

		expect(vm.formTemplate.template_ids).toEqual([])
		expect(templatesApi.getTemplates).toHaveBeenCalledTimes(2)
	})
})
