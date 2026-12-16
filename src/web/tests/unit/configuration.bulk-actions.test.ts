// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import endpointsApi from '@/app/api/endpoints.api'
import listenersApi from '@/app/api/listeners.api'
import sinksApi from '@/app/api/sinks.api'
import templatesApi from '@/app/api/templates.api'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { useListenerStore } from '@/stores/listeners.store'
import { useSinksStore } from '@/stores/sinks.store'
import { useTemplatesStore } from '@/stores/templates.store'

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
	beforeEach(() => {
		setActivePinia(createPinia())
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
})
