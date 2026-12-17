// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import itemsApi from '@/app/api/items.api'
import { useItemsStore } from '@/stores/items.store'
import { useTemplateItemsStore } from '@/stores/template-items.store'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import { BULK_BATCH_SIZE } from '@@/shared/constants/bulk.constant'
import type { IItems } from '@@/shared/types/item.type'

vi.mock('@/app/api/items.api', () => ({
	default: {
		getItems: vi.fn(),
		getItemsByState: vi.fn(),
		bulkUpdateItemStatus: vi.fn(),
		bulkDeleteItems: vi.fn()
	}
}))

const uiStubs = {
	UiButton: {
		template: '<button :disabled="disabled"><slot /></button>',
		props: ['disabled', 'variant', 'size', 'type']
	},
	UiIcon: { template: '<span />', props: ['name', 'size'] },
	UiDialog: {
		template: '<div v-if="open"><slot /></div>',
		props: ['open'],
		emits: ['update:open']
	},
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<h2><slot /></h2>' },
	UiDialogDescription: { template: '<p><slot /></p>' },
	UiDialogFooter: { template: '<div><slot /></div>' }
}

function makeItem(id: string, clusterUrl = '/alpha', admStatus = 1): IItems {
	return {
		item_id: id,
		host_template_id: 'ht-1',
		root_item_id: id,
		flags: 0,
		adm_status: admStatus,
		resolved_adm_status: admStatus,
		last_updated: '2026-01-01T00:00:00Z',
		outputs: [],
		type: 'dummy',
		name: `Item ${id}`,
		resolved_name: `Item ${id}`,
		cluster_url: clusterUrl
	} as IItems
}

describe('Item & Template Item Bulk Actions', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
	})

	it('fetches all matching items via getItems and getItemsByState when states filter is active', async () => {
		const store = useItemsStore()

		vi.mocked(itemsApi.getItems)
			.mockResolvedValueOnce({
				success: true,
				status_code: 200,
				data: { items: [makeItem('i-1'), makeItem('i-2')], total: 3 }
			})
			.mockResolvedValueOnce({
				success: true,
				status_code: 200,
				data: { items: [makeItem('i-3')], total: 3 }
			})

		const allNormal = await store.fetchAllMatchingItems(['/alpha'], 2)
		expect(allNormal.map((i) => i.item_id)).toEqual(['i-1', 'i-2', 'i-3'])
		expect(itemsApi.getItems).toHaveBeenCalledTimes(2)

		store.filter.states = ['failing']
		vi.mocked(itemsApi.getItemsByState).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { items: [makeItem('i-fail')], total: 1 }
		})

		const allByState = await store.fetchAllMatchingItems(['/alpha'], 200)
		expect(allByState.map((i) => i.item_id)).toEqual(['i-fail'])
		expect(itemsApi.getItemsByState).toHaveBeenCalledTimes(1)
	})

	it('batches bulkUpdateItemStatus and bulkDeleteItems and updates local store items', async () => {
		const store = useItemsStore()
		const many = Array.from({ length: BULK_BATCH_SIZE + 2 }, (_, idx) =>
			makeItem(`i-${idx}`, '/alpha', 1)
		)
		store.items = [...many]

		vi.mocked(itemsApi.bulkUpdateItemStatus).mockImplementation(async (payload) => ({
			success: true,
			status_code: 200,
			data: {
				succeeded: payload.items.map((item) => ({
					item_id: item.item_id,
					cluster_url: item.cluster_url
				})),
				failed: []
			}
		}))

		const progressCalls: Array<{ processed: number; total: number }> = []
		const updateRes = await store.bulkUpdateItemStatus(many, 0, (p) => progressCalls.push(p))

		expect(updateRes.succeeded).toHaveLength(BULK_BATCH_SIZE + 2)
		expect(updateRes.failed).toHaveLength(0)
		expect(itemsApi.bulkUpdateItemStatus).toHaveBeenCalledTimes(2)
		expect(progressCalls).toEqual([
			{ processed: BULK_BATCH_SIZE, total: BULK_BATCH_SIZE + 2 },
			{ processed: BULK_BATCH_SIZE + 2, total: BULK_BATCH_SIZE + 2 }
		])
		expect(store.items[0]?.adm_status).toBe(0)
		expect(store.items[0]?.resolved_adm_status).toBe(1)

		vi.mocked(itemsApi.bulkDeleteItems).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ item_id: 'i-0', cluster_url: '/alpha' }],
				failed: [{ item_id: 'i-1', cluster_url: '/alpha', error: 'In use' }]
			}
		})

		const deleteRes = await store.bulkDeleteItems([many[0]!, many[1]!])
		expect(deleteRes.succeeded.map((i) => i.item_id)).toEqual(['i-0'])
		expect(deleteRes.failed).toEqual([{ item: many[1], error: 'In use' }])
		expect(store.items.some((i) => i.item_id === 'i-0')).toBe(false)
		expect(store.items.some((i) => i.item_id === 'i-1')).toBe(true)
	})

	it('supports fetchAllMatchingItems, bulkUpdateItemStatus, and bulkDeleteItems in templateItemsStore', async () => {
		const store = useTemplateItemsStore()
		store.setTemplateId('tpl-1')
		const t1 = makeItem('ti-1', '/alpha', 1)
		store.items = [t1]

		vi.mocked(itemsApi.getItems).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { items: [t1], total: 1 }
		})

		const all = await store.fetchAllMatchingItems(['/alpha'])
		expect(all).toHaveLength(1)

		vi.mocked(itemsApi.bulkUpdateItemStatus).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ item_id: 'ti-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkUpdateItemStatus([t1], 0)
		expect(store.items[0]?.adm_status).toBe(0)
		expect(store.items[0]?.resolved_adm_status).toBe(1)

		vi.mocked(itemsApi.bulkDeleteItems).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ item_id: 'ti-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkDeleteItems([t1])
		expect(store.items).toHaveLength(0)
	})

	it('renders AppBulkActionBar and AppModalBulkStatus and emits expected events', async () => {
		const bar = mount(AppBulkActionBar, {
			props: {
				selectedCount: 2,
				totalCount: 10,
				showSelectAll: true,
				scopeLabel: 'this page',
				singularLabel: 'template item',
				pluralLabel: 'template items',
				testId: 'template-item-bulk-action-bar'
			},
			global: { stubs: uiStubs }
		})

		expect(bar.text()).toContain('2 template items selected · this page')
		const buttons = bar.findAll('button')
		await buttons[0]!.trigger('click')
		await buttons[1]!.trigger('click')
		await buttons[2]!.trigger('click')
		await buttons[3]!.trigger('click')

		expect(bar.emitted('select-all')).toHaveLength(1)
		expect(bar.emitted('unselect-all')).toHaveLength(1)
		expect(bar.emitted('update-status')).toHaveLength(1)
		expect(bar.emitted('delete')).toHaveLength(1)

		const modal = mount(AppModalBulkStatus, {
			props: {
				showModal: true,
				selectedCount: 1,
				title: 'Update Item Status'
			},
			global: { stubs: uiStubs }
		})

		expect(modal.text()).toContain('Select the new status for 1 selected item.')
		const inactiveRadio = modal.findAll('input[type="radio"]')[1]!
		await inactiveRadio.setValue(true)
		const submitBtn = modal.findAll('button')[1]!
		await submitBtn.trigger('click')

		expect(modal.emitted('confirm')?.[0]).toEqual([0])
	})
})
