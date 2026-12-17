// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ModalConfirmation from '@/components/modal/ModalConfirmation.vue'
import { resetConfirmState, useConfirm } from '@/composables/useConfirm'

const uiStubs = {
	UiDialog: {
		name: 'UiDialog',
		props: ['open'],
		emits: ['update:open'],
		template: '<div v-if="open" data-test="dialog"><slot /></div>'
	},
	UiDialogContent: {
		name: 'UiDialogContent',
		emits: ['escape-key-down', 'pointer-down-outside', 'interact-outside'],
		template: '<div data-test="dialog-content"><slot /></div>'
	},
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<h2><slot /></h2>' },
	UiDialogDescription: { template: '<p><slot /></p>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiButton: {
		props: ['disabled', 'variant'],
		emits: ['click'],
		template:
			'<button type="button" :disabled="disabled" :data-variant="variant" @click="$emit(\'click\', $event)"><slot /></button>'
	},
	UiIcon: {
		props: ['name'],
		template: '<span :data-icon="name" />'
	}
}

describe('Global ModalConfirmation & useConfirm', () => {
	beforeEach(() => {
		resetConfirmState()
	})

	afterEach(() => {
		resetConfirmState()
	})

	it('renders title, badge, plain multiline description, and resolves confirm/cancel', async () => {
		const wrapper = mount(ModalConfirmation, { global: { stubs: uiStubs } })
		const { confirm } = useConfirm()

		const promise = confirm({
			title: 'Delete Host',
			badge: 'Delete',
			badgeTone: 'destructive',
			description: 'Line one\n\nLine two',
			confirmText: 'Delete',
			confirmVariant: 'destructive',
			cancelText: 'Cancel'
		})

		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)
		expect(wrapper.find('h2').text()).toBe('Delete Host')
		expect(wrapper.text()).toContain('Delete')
		const lines = wrapper.findAll('p span.flex span')
		expect(lines.map((l) => l.text())).toEqual(['Line one', 'Line two'])

		const deleteBtn = wrapper
			.findAll('button')
			.find(
				(b) =>
					b.text().trim() === 'Delete' && b.attributes('data-variant') === 'destructive'
			)
		expect(deleteBtn).toBeTruthy()
		await deleteBtn!.trigger('click')

		expect(await promise).toBe('confirm')
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)

		const secondPromise = confirm({ title: 'Confirm Action' })
		await flushPromises()
		const cancelBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Cancel')
		await cancelBtn!.trigger('click')
		expect(await secondPromise).toBe('cancel')
	})

	it('renders rich description segments with strong emphasis and handles secondary action', async () => {
		const wrapper = mount(ModalConfirmation, { global: { stubs: uiStubs } })
		const { confirm } = useConfirm()

		const promise = confirm({
			title: 'Reassign user role?',
			description: [
				{ text: 'User is in ' },
				{ text: 'Member', strong: true },
				{ text: ' -> ' },
				{ text: 'Admin', strong: true }
			],
			cancelText: 'Keep editing',
			secondaryText: 'Discard changes',
			confirmText: 'Save changes'
		})

		await flushPromises()
		const strongTexts = wrapper.findAll('strong').map((el) => el.text())
		expect(strongTexts).toEqual(['Member', 'Admin'])

		const discardBtn = wrapper
			.findAll('button')
			.find((b) => b.text().trim() === 'Discard changes')
		await discardBtn!.trigger('click')

		expect(await promise).toBe('secondary')
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
	})

	it('displays loading state, blocks dismiss while onConfirm is pending, and closes when resolved', async () => {
		const wrapper = mount(ModalConfirmation, { global: { stubs: uiStubs } })
		const { confirm } = useConfirm()

		let resolveAsync!: (val: boolean) => void
		const onConfirm = vi.fn(
			() =>
				new Promise<boolean>((resolve) => {
					resolveAsync = resolve
				})
		)

		const promise = confirm({
			title: 'Unsaved Changes',
			cancelText: 'Cancel',
			secondaryText: 'Discard & Leave',
			confirmText: 'Save & Leave',
			confirmLoadingText: 'Saving...',
			onConfirm
		})

		await flushPromises()
		const saveBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Save & Leave')
		await saveBtn!.trigger('click')
		await flushPromises()

		expect(onConfirm).toHaveBeenCalledTimes(1)
		expect(wrapper.text()).toContain('Saving...')
		expect(wrapper.find('[data-icon="loading"]').exists()).toBe(true)

		wrapper.findAll('button').forEach((btn) => {
			expect(btn.attributes('disabled')).toBeDefined()
		})

		// Attempt to dismiss via UiDialog update:open and escape key while loading
		wrapper.findComponent({ name: 'UiDialog' }).vm.$emit('update:open', false)
		const escEvent = { preventDefault: vi.fn() }
		wrapper.findComponent({ name: 'UiDialogContent' }).vm.$emit('escape-key-down', escEvent)
		expect(escEvent.preventDefault).toHaveBeenCalled()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)

		resolveAsync(true)
		await flushPromises()
		expect(await promise).toBe('confirm')
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
	})

	it('keeps dialog open when async onConfirm returns false or throws', async () => {
		const wrapper = mount(ModalConfirmation, { global: { stubs: uiStubs } })
		const { confirm } = useConfirm()

		const onConfirm = vi
			.fn()
			.mockResolvedValueOnce(false)
			.mockRejectedValueOnce(new Error('fail'))
		const promise = confirm({
			title: 'Save Pipeline',
			confirmText: 'Save',
			onConfirm
		})

		await flushPromises()
		const saveBtn = () => wrapper.findAll('button').find((b) => b.text().trim() === 'Save')!

		await saveBtn().trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)
		expect(saveBtn().attributes('disabled')).toBeUndefined()

		await saveBtn().trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)
		expect(saveBtn().attributes('disabled')).toBeUndefined()

		const cancelBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Cancel')!
		await cancelBtn.trigger('click')
		expect(await promise).toBe('cancel')
	})

	it('resolves previous non-loading prompt with cancel when confirm is called again', async () => {
		mount(ModalConfirmation, { global: { stubs: uiStubs } })
		const { confirm } = useConfirm()

		const firstPromise = confirm({ title: 'First' })
		const secondPromise = confirm({ title: 'Second' })

		expect(await firstPromise).toBe('cancel')

		const { handleCancel } = useConfirm()
		handleCancel()
		expect(await secondPromise).toBe('cancel')
	})

	it('does not mutate caller options when setConfirmLoadingText is called', async () => {
		const { confirm, setConfirmLoadingText, confirmState, handleCancel } = useConfirm()
		const originalOptions = {
			title: 'Delete Hosts',
			confirmText: 'Delete',
			confirmLoadingText: 'Deleting...'
		}

		const promise = confirm(originalOptions)
		setConfirmLoadingText('Deleting 2 / 5...')

		expect(confirmState.options?.confirmLoadingText).toBe('Deleting 2 / 5...')
		expect(originalOptions.confirmLoadingText).toBe('Deleting...')

		handleCancel()
		expect(await promise).toBe('cancel')
	})
})
