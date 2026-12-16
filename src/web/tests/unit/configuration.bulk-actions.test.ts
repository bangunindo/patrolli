// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import endpointsApi from '@/app/api/endpoints.api'
import listenersApi from '@/app/api/listeners.api'
import sinksApi from '@/app/api/sinks.api'
import templatesApi from '@/app/api/templates.api'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import SinkTable from '@/components/configuration/sinks/Table.vue'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { useListenerStore } from '@/stores/listeners.store'
import { useSinksStore } from '@/stores/sinks.store'
import { useTemplatesStore } from '@/stores/templates.store'
import { globalStubs } from './helpers/configuration-filters.setup'

const { confirmMock } = vi.hoisted(() => ({
	confirmMock: vi.fn()
}))
vi.mock('@/composables/useConfirm', () => ({
	useConfirm: () => ({
		confirm: confirmMock
	})
}))

vi.mock('vue-router', () => ({
	useRoute: () => ({ query: {} }),
	useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('@/app/api/endpoints.api', () => ({
	default: {
		getEndpoints: vi.fn(),
		bulkUpdateEndpointStatus: vi.fn(),
		bulkDeleteEndpoints: vi.fn()
	}
}))

vi.mock('@/app/api/listeners.api', () => ({
	default: {
		getListeners: vi.fn(),
		bulkUpdateListenerStatus: vi.fn(),
		bulkDeleteListeners: vi.fn()
	}
}))

vi.mock('@/app/api/sinks.api', () => ({
	default: {
		getSinks: vi.fn(),
		deleteSink: vi.fn(),
		bulkUpdateSinkStatus: vi.fn(),
		bulkDeleteSinks: vi.fn()
	}
}))

vi.mock('@/app/api/templates.api', () => ({
	default: {
		getTemplates: vi.fn(),
		bulkDeleteTemplates: vi.fn()
	}
}))

const uiStubs = {
	UiButton: {
		template: '<button :disabled="disabled"><slot /></button>',
		props: ['disabled', 'variant', 'size', 'type']
	}
}

describe('Configuration Bulk Actions (Endpoints, Listeners, Sinks, Templates)', () => {
	let pinia: ReturnType<typeof createPinia>

	beforeEach(() => {
		pinia = createPinia()
		setActivePinia(pinia)
		vi.clearAllMocks()
	})

	it('supports fetchAllMatching, bulkUpdateStatus, and bulkDelete in endpointsStore', async () => {
		const store = useEndpointsStore()
		const ep1 = {
			endpoint_id: 'ep-1',
			host_id: 'h-1',
			host_name: 'Host 1',
			name: 'EP 1',
			adm_status: 1,
			config: { type: 'http' },
			last_updated: '2026-01-01T00:00:00Z',
			cluster_url: '/alpha'
		} as any
		store.endpoints = [ep1]

		vi.mocked(endpointsApi.getEndpoints).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { endpoints: [ep1], total: 1 }
		})
		const all = await store.fetchAllMatchingEndpoints(['/alpha'])
		expect(all).toHaveLength(1)

		vi.mocked(endpointsApi.bulkUpdateEndpointStatus).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ endpoint_id: 'ep-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkUpdateEndpointStatus([ep1], 0)
		expect(store.endpoints[0]?.adm_status).toBe(0)

		vi.mocked(endpointsApi.bulkDeleteEndpoints).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ endpoint_id: 'ep-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkDeleteEndpoints([ep1])
		expect(store.endpoints).toHaveLength(0)
	})

	it('supports fetchAllMatching, bulkUpdateStatus, and bulkDelete in listenerStore', async () => {
		const store = useListenerStore()
		const ln1 = {
			listener_id: 'ln-1',
			name: 'Listener 1',
			adm_status: 1,
			config: { type: 'syslog' },
			labels: {},
			batch: { batch_size: 10 },
			disable_cluster_forwarding: false,
			worker_count: 1,
			last_updated: '2026-01-01T00:00:00Z',
			cluster_url: '/alpha'
		} as any
		store.listeners = [ln1]

		vi.mocked(listenersApi.getListeners).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { listeners: [ln1], total: 1 }
		})
		const all = await store.fetchAllMatchingListeners(['/alpha'])
		expect(all).toHaveLength(1)

		vi.mocked(listenersApi.bulkUpdateListenerStatus).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ listener_id: 'ln-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkUpdateListenerStatus([ln1], 0)
		expect(store.listeners[0]?.adm_status).toBe(0)

		vi.mocked(listenersApi.bulkDeleteListeners).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ listener_id: 'ln-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkDeleteListeners([ln1])
		expect(store.listeners).toHaveLength(0)
	})

	it('supports fetchAllMatching, bulkUpdateStatus, and bulkDelete in sinksStore', async () => {
		const store = useSinksStore()
		const sk1 = {
			sink_id: 'sk-1',
			name: 'Sink 1',
			adm_status: 1,
			cluster_url: '/alpha'
		} as any
		store.sinks = [sk1]

		vi.mocked(sinksApi.getSinks).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { sinks: [sk1], total: 1 }
		})
		const all = await store.fetchAllMatchingSinks(['/alpha'])
		expect(all).toHaveLength(1)

		vi.mocked(sinksApi.bulkUpdateSinkStatus).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ sink_id: 'sk-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkUpdateSinkStatus([sk1], 0)
		expect(store.sinks[0]?.adm_status).toBe(0)

		vi.mocked(sinksApi.bulkDeleteSinks).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ sink_id: 'sk-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkDeleteSinks([sk1])
		expect(store.sinks).toHaveLength(0)
	})

	it('supports fetchAllMatching and bulkDelete in templatesStore', async () => {
		const store = useTemplatesStore()
		const tpl1 = {
			template_id: 'tpl-1',
			name: 'Template 1',
			labels: '',
			cluster_url: '/alpha'
		}
		store.templates = [tpl1]

		vi.mocked(templatesApi.getTemplates).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { templates: [tpl1], total: 1 }
		})
		const all = await store.fetchAllMatchingTemplates()
		expect(all).toHaveLength(1)

		vi.mocked(templatesApi.bulkDeleteTemplates).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ template_id: 'tpl-1', cluster_url: '/alpha' }], failed: [] }
		})
		await store.bulkDeleteTemplates([tpl1])
		expect(store.templates).toHaveLength(0)
	})

	it('hides Update status button in AppBulkActionBar when showUpdateStatus is false', () => {
		const bar = mount(AppBulkActionBar, {
			props: {
				selectedCount: 3,
				totalCount: 10,
				showSelectAll: true,
				scopeLabel: 'this page',
				showUpdateStatus: false,
				singularLabel: 'template',
				pluralLabel: 'templates',
				testId: 'template-bulk-action-bar'
			},
			global: { stubs: uiStubs }
		})

		const texts = bar.findAll('button').map((b) => b.text().trim())
		expect(texts).toEqual(['Select all (10)', 'Unselect all', 'Delete'])
	})

	it('refetches sinks after single delete when backend returns 204 (undefined), and skips when success is false', async () => {
		const store = useSinksStore()
		const sk1 = {
			sink_id: 'sk-1',
			name: 'Sink 1',
			labels: '',
			adm_status: 1,
			cluster_url: '/alpha',
			config: { type: 'file', file_path: '/tmp/a.log' },
			batch: { batch_size: 100, batch_timeout: 1000 },
			channel: { type: 'memory', compression: 'none' }
		} as any
		store.sinks = [sk1]
		store.pagination.totalRecords = 1

		vi.mocked(sinksApi.getSinks).mockResolvedValue({
			success: true,
			status_code: 200,
			data: { sinks: [sk1], total: 1 }
		})

		const wrapper = mount(SinkTable, {
			global: {
				plugins: [pinia],
				stubs: {
					...globalStubs,
					AppModalBulkStatus: true,
					AppTable: {
						props: ['data'],
						template: '<div><slot name="col.action" :data="data[0]" /></div>'
					},
					UiDropdownMenu: { template: '<div><slot /></div>' },
					UiDropdownMenuTrigger: { template: '<div><slot /></div>' },
					UiDropdownMenuContent: { template: '<div><slot /></div>' },
					UiDropdownMenuSeparator: { template: '<hr />' },
					UiDropdownMenuItem: {
						emits: ['click'],
						template:
							'<button type="button" @click="$emit(\'click\')"><slot /></button>'
					}
				}
			}
		})
		await flushPromises()
		vi.mocked(sinksApi.getSinks).mockClear()

		const deleteBtn = wrapper.findAll('button').find((b) => b.text().includes('Delete Sink'))
		expect(deleteBtn).toBeDefined()

		const deleteSpy = vi.spyOn(store, 'deleteSink')

		// 1) HTTP 204 No Content -> deleteSink returns undefined -> must refetch
		deleteSpy.mockResolvedValueOnce(undefined)
		await deleteBtn!.trigger('click')
		expect(confirmMock).toHaveBeenCalledTimes(1)
		const onConfirm204 = confirmMock.mock.calls.at(-1)?.[0]?.onConfirm
		await onConfirm204()
		expect(sinksApi.getSinks).toHaveBeenCalledTimes(1)

		// 2) Explicit failure -> deleteSink returns { success: false } -> must NOT refetch
		deleteSpy.mockResolvedValueOnce({ success: false } as any)
		await deleteBtn!.trigger('click')
		const onConfirmFail = confirmMock.mock.calls.at(-1)?.[0]?.onConfirm
		await onConfirmFail()
		expect(sinksApi.getSinks).toHaveBeenCalledTimes(1)
	})
})
