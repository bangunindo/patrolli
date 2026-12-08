// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import ModalConfirmation from '@/components/modal/ModalConfirmation.vue'
import { resetConfirmState } from '@/composables/useConfirm'
import PipelineBuilderPage from '@/pages/pipeline/[pipeline_id]/builder/[canvas_id].vue'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'

vi.stubGlobal('definePageMeta', vi.fn())

const routerPush = vi.fn()
let capturedLeaveGuard: ((to: any, from: any, next: (arg?: boolean) => void) => void) | null = null

vi.mock('vue-router', () => ({
	useRoute: () => ({
		params: { pipeline_id: 'pipe-1', canvas_id: 'canvas-1' },
		query: {}
	}),
	useRouter: () => ({
		push: routerPush
	}),
	onBeforeRouteLeave: (guard: typeof capturedLeaveGuard) => {
		capturedLeaveGuard = guard
	}
}))

vi.mock('@/app/helpers/app.helper', () => ({
	default: {
		getBaseURLs: () => [],
		getDefaultClusterValue: () => '',
		getClusterValue: (val: string) => val,
		parseClustersFromSource: () => []
	}
}))

const PageWithConfirmHost = defineComponent({
	components: { PipelineBuilderPage, ModalConfirmation },
	template: '<div><PipelineBuilderPage /><ModalConfirmation /></div>'
})

const stubs = {
	CanvasTopNav: { template: '<div />' },
	BuilderCanvas: { template: '<div />' },
	NodeConfigDrawer: { template: '<div />' },
	ProcessorGroupDrawer: { template: '<div />' },
	PreviewDataModal: { template: '<div />' },
	UiDialog: {
		props: ['open'],
		emits: ['update:open'],
		template: '<div v-if="open" data-test="dialog"><slot /></div>'
	},
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<h2><slot /></h2>' },
	UiDialogDescription: { template: '<p><slot /></p>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiButton: {
		props: ['disabled', 'variant'],
		emits: ['click'],
		template:
			'<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
	},
	UiIcon: true
}

describe('Pipeline Builder Unsaved Changes Protection', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		resetConfirmState()
		capturedLeaveGuard = null
		routerPush.mockReset()
		vi.clearAllMocks()
	})

	afterEach(() => {
		resetConfirmState()
	})

	const mountBuilderPage = async (options?: { isDirty?: boolean }) => {
		const store = usePipelineBuildStore()
		vi.spyOn(store, 'loadBuilder').mockResolvedValue(undefined)
		store.isDirty = options?.isDirty ?? false

		const wrapper = mount(PageWithConfirmHost, {
			global: { stubs }
		})
		await flushPromises()
		return { wrapper, store }
	}

	it('allows route navigation without opening confirmation modal when store.isDirty is false', async () => {
		const { wrapper } = await mountBuilderPage({ isDirty: false })
		const nextFn = vi.fn()

		expect(capturedLeaveGuard).toBeTypeOf('function')
		capturedLeaveGuard!(
			{ fullPath: '/pipeline' },
			{ fullPath: '/pipeline/1/builder/c1' },
			nextFn
		)
		await flushPromises()

		expect(nextFn).toHaveBeenCalledWith()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
	})

	it('blocks navigation and opens Unsaved Changes modal when dirty, staying on canvas on Cancel', async () => {
		const { wrapper } = await mountBuilderPage({ isDirty: true })
		const nextFn = vi.fn()

		capturedLeaveGuard!(
			{ fullPath: '/pipeline' },
			{ fullPath: '/pipeline/1/builder/c1' },
			nextFn
		)
		await flushPromises()

		expect(nextFn).toHaveBeenCalledWith(false)
		const dialog = wrapper.find('[data-test="dialog"]')
		expect(dialog.exists()).toBe(true)
		expect(dialog.text()).toContain('Unsaved Changes')
		expect(dialog.text()).toContain('Discard & Leave')
		expect(dialog.text()).toContain('Save & Leave')

		const cancelBtn = dialog.findAll('button').find((b) => b.text().trim() === 'Cancel')!
		await cancelBtn.trigger('click')
		await flushPromises()

		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
		expect(routerPush).not.toHaveBeenCalled()
	})

	it('discards changes and navigates to target route when Discard & Leave is clicked', async () => {
		const { wrapper, store } = await mountBuilderPage({ isDirty: true })
		const nextFn = vi.fn()

		capturedLeaveGuard!(
			{ fullPath: '/pipeline?cluster=c1' },
			{ fullPath: '/pipeline/1/builder/c1' },
			nextFn
		)
		await flushPromises()

		const discardBtn = wrapper
			.find('[data-test="dialog"]')
			.findAll('button')
			.find((b) => b.text().trim() === 'Discard & Leave')!
		await discardBtn.trigger('click')
		await flushPromises()

		expect(store.isDirty).toBe(false)
		expect(routerPush).toHaveBeenCalledWith('/pipeline?cluster=c1')
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
	})

	it('shows Saving... loading state during saveGraph and navigates on Save & Leave success', async () => {
		const { wrapper, store } = await mountBuilderPage({ isDirty: true })
		let resolveSave!: (ok: boolean) => void
		const saveSpy = vi.spyOn(store, 'saveGraph').mockImplementation(
			() =>
				new Promise<boolean>((resolve) => {
					resolveSave = resolve
				})
		)

		capturedLeaveGuard!(
			{ fullPath: '/pipeline' },
			{ fullPath: '/pipeline/1/builder/c1' },
			vi.fn()
		)
		await flushPromises()

		const dialog = () => wrapper.find('[data-test="dialog"]')
		const saveBtn = dialog()
			.findAll('button')
			.find((b) => b.text().trim() === 'Save & Leave')!
		await saveBtn.trigger('click')
		await flushPromises()

		expect(saveSpy).toHaveBeenCalledTimes(1)
		expect(dialog().text()).toContain('Saving...')
		dialog()
			.findAll('button')
			.forEach((btn) => {
				expect(btn.attributes('disabled')).toBeDefined()
			})

		resolveSave(true)
		await flushPromises()

		expect(routerPush).toHaveBeenCalledWith('/pipeline')
		expect(dialog().exists()).toBe(false)
	})

	it('keeps modal open and aborts navigation when saveGraph returns false', async () => {
		const { wrapper, store } = await mountBuilderPage({ isDirty: true })
		vi.spyOn(store, 'saveGraph').mockResolvedValue(false)

		capturedLeaveGuard!(
			{ fullPath: '/pipeline' },
			{ fullPath: '/pipeline/1/builder/c1' },
			vi.fn()
		)
		await flushPromises()

		const saveBtn = wrapper
			.find('[data-test="dialog"]')
			.findAll('button')
			.find((b) => b.text().trim() === 'Save & Leave')!
		await saveBtn.trigger('click')
		await flushPromises()

		expect(routerPush).not.toHaveBeenCalled()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)
		expect(wrapper.find('[data-test="dialog"]').text()).toContain('Save & Leave')
	})

	it('closes open confirmation modal when builder page unmounts', async () => {
		const { wrapper } = await mountBuilderPage({ isDirty: true })

		capturedLeaveGuard!(
			{ fullPath: '/pipeline' },
			{ fullPath: '/pipeline/1/builder/c1' },
			vi.fn()
		)
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)

		wrapper.unmount()
		await flushPromises()

		const freshHost = mount(ModalConfirmation, { global: { stubs } })
		expect(freshHost.find('[data-test="dialog"]').exists()).toBe(false)
	})
})
