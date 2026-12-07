// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import itemsApi from '@/app/api/items.api'
import { useTemplatesStore } from '@/stores/templates.store'

vi.mock('@/app/api/items.api', () => ({
	default: {
		getItems: vi.fn(),
		getItemById: vi.fn(),
		createItemForTemplate: vi.fn()
	}
}))

describe('useTemplatesStore.cloneTemplateItems', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
	})

	it('returns fetchFailed: true and logs error when itemsApi.getItems returns success: false', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
		vi.mocked(itemsApi.getItems).mockResolvedValue({
			success: false,
			error: { title: 'Error', detail: 'Unauthorized' }
		} as any)

		const store = useTemplatesStore()
		const result = await store.cloneTemplateItems('src-tpl', 'dst-tpl')

		expect(result).toEqual({
			total: 0,
			succeeded: 0,
			failed: 0,
			fetchFailed: true,
			failures: []
		})
		expect(itemsApi.createItemForTemplate).not.toHaveBeenCalled()
		expect(errorSpy).toHaveBeenCalledTimes(1)
		errorSpy.mockRestore()
	})

	it('returns fetchFailed: true and logs error when itemsApi.getItems throws an error', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
		vi.mocked(itemsApi.getItems).mockRejectedValue(new Error('network error'))

		const store = useTemplatesStore()
		const result = await store.cloneTemplateItems('src-tpl', 'dst-tpl')

		expect(result).toEqual({
			total: 0,
			succeeded: 0,
			failed: 0,
			fetchFailed: true,
			failures: []
		})
		expect(itemsApi.createItemForTemplate).not.toHaveBeenCalled()
		expect(errorSpy).toHaveBeenCalledTimes(1)
		errorSpy.mockRestore()
	})

	it('clones only direct template items and reports fetchFailed: false on success', async () => {
		vi.mocked(itemsApi.getItems).mockResolvedValue({
			success: true,
			data: {
				total: 2,
				items: [
					{ item_id: 'direct-1', template_item_id: null },
					{ item_id: 'inherited-1', template_item_id: 'parent-item-1' }
				]
			}
		} as any)

		vi.mocked(itemsApi.getItemById).mockResolvedValue({
			success: true,
			data: {
				item_id: 'direct-1',
				name: 'CPU Usage',
				schedule: '30s',
				timeout_ms: 1000,
				adm_status: 1,
				flags: 0,
				labels: { env: 'prod' },
				config: { type: 'snmp', config: { oid: '1.3.6.1.2.1.1.1.0' } }
			}
		} as any)

		vi.mocked(itemsApi.createItemForTemplate).mockResolvedValue({ success: true } as any)

		const store = useTemplatesStore()
		const result = await store.cloneTemplateItems(
			'src-tpl',
			'dst-tpl',
			['http://c1'],
			['http://c2']
		)

		expect(result).toEqual({
			total: 1,
			succeeded: 1,
			failed: 0,
			fetchFailed: false,
			failures: []
		})
		expect(itemsApi.getItemById).toHaveBeenCalledTimes(1)
		expect(itemsApi.getItemById).toHaveBeenCalledWith('direct-1', ['http://c1'])
		expect(itemsApi.createItemForTemplate).toHaveBeenCalledTimes(1)
		expect(itemsApi.createItemForTemplate).toHaveBeenCalledWith(
			'dst-tpl',
			expect.objectContaining({
				name: 'CPU Usage',
				schedule: '30s',
				timeout_ms: 1000,
				labels: { env: 'prod' },
				config: { type: 'snmp', config: { oid: '1.3.6.1.2.1.1.1.0' } }
			}),
			['http://c2']
		)
	})

	it('records failure details and logs errors on partial item failures', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

		vi.mocked(itemsApi.getItems).mockResolvedValue({
			success: true,
			data: {
				total: 3,
				items: [
					{ item_id: 'ok-1', name: 'Disk Space', template_item_id: null },
					{ item_id: 'fail-create', name: 'Memory Usage', template_item_id: null },
					{ item_id: 'fail-detail', name: 'Network IO', template_item_id: null }
				]
			}
		} as any)

		vi.mocked(itemsApi.getItemById).mockImplementation(async (id: string) => {
			if (id === 'fail-detail') {
				throw new Error('detail timeout')
			}
			return {
				success: true,
				data: {
					item_id: id,
					name: id === 'ok-1' ? 'Disk Space' : 'Memory Usage',
					schedule: '30s',
					timeout_ms: 1000,
					adm_status: 1,
					flags: 0,
					labels: {},
					config: { type: 'snmp', config: { oid: '1.3.6.1' } }
				}
			} as any
		})

		vi.mocked(itemsApi.createItemForTemplate).mockImplementation(
			async (_tplId: string, payload: any) => {
				if (payload.name === 'Memory Usage') {
					return {
						success: false,
						error: { title: 'Conflict', detail: 'Duplicate item name' }
					} as any
				}
				return { success: true } as any
			}
		)

		const store = useTemplatesStore()
		const result = await store.cloneTemplateItems('src-tpl', 'dst-tpl')

		expect(result).toEqual({
			total: 3,
			succeeded: 1,
			failed: 2,
			fetchFailed: false,
			failures: [
				{
					itemId: 'fail-create',
					name: 'Memory Usage',
					reason: 'Duplicate item name'
				},
				{
					itemId: 'fail-detail',
					name: 'Network IO',
					reason: 'detail timeout'
				}
			]
		})
		expect(errorSpy).toHaveBeenCalledTimes(2)
		errorSpy.mockRestore()
	})
})
