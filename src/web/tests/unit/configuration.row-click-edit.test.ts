// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppTable from '@/components/app/AppTable.vue'
import HostModalDetail from '@/components/configuration/host/ModalDetail.vue'
import ItemModalDetail from '@/components/configuration/items/ModalDetail.vue'
import { resetConfirmState, useConfirm } from '@/composables/useConfirm'
import { useEditConfirm } from '@/composables/useEditConfirm'
import { useItemsStore } from '@/stores/items.store'
import { FormMode } from '@@/shared/types/app.type'
import itemsApi from '@/app/api/items.api'

vi.mock('@/app/api/items.api', () => ({ default: { getItemById: vi.fn() } }))

const slot = { template: '<div><slot /></div>' }
const stubs = {
	UiIcon: true,
	UiCheckbox: { template: '<button type="button" role="checkbox" />' },
	UiButton: { template: '<button type="button"><slot /></button>' },
	UiBadge: slot,
	UiDialog: slot,
	UiDialogContent: slot,
	UiDialogHeader: slot,
	UiDialogTitle: slot,
	UiDialogFooter: slot,
	ExecuteNowButton: true
}

describe('AppTable row click', () => {
	const rows = [
		{ id: 1, name: 'one' },
		{ id: 2, name: 'two' }
	]
	const mountTable = (props = {}) =>
		mount(AppTable, {
			props: {
				columns: [{ key: 'name' }],
				data: rows,
				useSelection: true,
				noPagination: true,
				...props
			},
			slots: {
				'col.name': '<span class="cell">x</span><button class="inner">link</button>',
				'col.action': '<div class="action">menu</div>'
			},
			global: { stubs },
			attachTo: document.body
		})

	afterEach(() => {
		window.getSelection()?.removeAllRanges()
		document.body.innerHTML = ''
	})

	it('emits the clicked row and supports Enter', async () => {
		const wrapper = mountTable({ rowClickable: true })
		await wrapper.findAll('.cell')[1]!.trigger('click')
		await wrapper.findAll('tbody tr')[0]!.trigger('keydown', { key: 'Enter' })
		expect(wrapper.emitted('row-click')).toEqual([[rows[1]], [rows[0]]])
	})

	it('cancels the Enter key press so it cannot activate a button in the opened modal', () => {
		const wrapper = mountTable({ rowClickable: true })
		const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
		wrapper.find('tbody tr').element.dispatchEvent(event)
		expect(event.defaultPrevented).toBe(true)
	})

	it('ignores the checkbox, action cell, inner buttons, and Enter on inner buttons', async () => {
		const wrapper = mountTable({ rowClickable: true })
		await wrapper.find('tbody [role="checkbox"]').trigger('click')
		await wrapper.find('tbody td').trigger('click')
		await wrapper.find('.action').trigger('click')
		await wrapper.find('.inner').trigger('click')
		await wrapper.find('.inner').trigger('keydown', { key: 'Enter' })
		expect(wrapper.emitted('row-click')).toBeUndefined()
	})

	it('ignores the click that ends a text selection in the row', async () => {
		const wrapper = mountTable({ rowClickable: true })
		const cell = wrapper.find('.cell')
		vi.spyOn(window, 'getSelection').mockReturnValueOnce({
			type: 'Range',
			anchorNode: cell.element.firstChild
		} as unknown as Selection)
		await cell.trigger('click')
		expect(wrapper.emitted('row-click')).toBeUndefined()
	})

	it('is opt-in, while every table gets the highlight', async () => {
		const wrapper = mountTable({ selected: [rows[0]] })
		await wrapper.find('.cell').trigger('click')
		const [selected, normal] = wrapper.findAll('tbody tr')
		expect(wrapper.emitted('row-click')).toBeUndefined()
		expect(normal!.attributes('tabindex')).toBeUndefined()
		expect(selected!.classes().join(' ')).toMatch(/(^| )bg-sky-/)
		expect(normal!.classes().join(' ')).toMatch(/(^| )hover:bg-sky-/)
		expect(normal!.classes().join(' ')).not.toMatch(/(^| )bg-sky-/)
	})
})

describe('detail modal Edit button', () => {
	beforeEach(() => setActivePinia(createPinia()))

	const host = { host_id: 'h1', name: 'Host 1', adm_status: 1, labels: {} } as any
	const editButton = (wrapper: ReturnType<typeof mount>) =>
		wrapper.findAll('button').find((b) => b.text() === 'Edit')

	it('emits the displayed resource', async () => {
		const wrapper = mount(HostModalDetail, {
			props: { showModal: true, host, showEdit: true },
			global: { stubs }
		})
		await editButton(wrapper)!.trigger('click')
		expect(wrapper.emitted('edit')).toEqual([[host]])
	})

	it('is hidden unless requested and disabled until the item is loaded', () => {
		const hidden = mount(HostModalDetail, {
			props: { showModal: true, host },
			global: { stubs }
		})
		expect(editButton(hidden)).toBeUndefined()

		const loading = mount(ItemModalDetail, {
			props: { showModal: true, item: null, showEdit: true },
			global: { stubs }
		})
		expect(editButton(loading)!.attributes('disabled')).toBeDefined()
	})
})

describe('useEditConfirm', () => {
	afterEach(resetConfirmState)

	it('resolves true only when confirmed and names the resource', async () => {
		const { confirmState, handleConfirm, handleCancel } = useConfirm()
		const { confirmEdit } = useEditConfirm('Host')

		const accepted = confirmEdit('Host 1')
		expect(confirmState.options?.description).toContain('Host: Host 1')
		await handleConfirm()
		expect(await accepted).toBe(true)

		const cancelled = confirmEdit('Host 1')
		handleCancel()
		expect(await cancelled).toBe(false)
	})
})

describe('items store detail requests', () => {
	it('ignores a slow detail response after another item is opened for edit', async () => {
		setActivePinia(createPinia())
		const store = useItemsStore()
		let resolveSlow!: (value: any) => void
		vi.mocked(itemsApi.getItemById).mockReturnValueOnce(
			new Promise((resolve) => (resolveSlow = resolve))
		)

		const slow = store.fetchItemById('slow')
		store.toggleItemsModalForm(true, FormMode.UPDATE, { item_id: 'edited' } as any)
		resolveSlow({ success: true, data: { item_id: 'slow' } })
		await slow
		await flushPromises()

		expect(store.currentItem?.item_id).toBe('edited')
	})
})
