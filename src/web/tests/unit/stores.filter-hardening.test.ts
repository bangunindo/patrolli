// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
	mockGetEndpoints,
	mockGetHosts,
	mockGetItems,
	mockGetListeners,
	mockGetNodes,
	mockGetTemplates,
	mockGetPipelines,
	mockGetUsers,
	mockGetUserSummary,
	mockGetProcessors
} = vi.hoisted(() => ({
	mockGetEndpoints: vi.fn(),
	mockGetHosts: vi.fn(),
	mockGetItems: vi.fn(),
	mockGetListeners: vi.fn(),
	mockGetNodes: vi.fn(),
	mockGetTemplates: vi.fn(),
	mockGetPipelines: vi.fn(),
	mockGetUsers: vi.fn(),
	mockGetUserSummary: vi.fn(),
	mockGetProcessors: vi.fn()
}))

vi.mock('@/app/api/endpoints.api', () => ({
	default: { getEndpoints: mockGetEndpoints }
}))

vi.mock('@/app/api/hosts.api', () => ({
	default: { getHosts: mockGetHosts }
}))

vi.mock('@/app/api/items.api', () => ({
	default: { getItems: mockGetItems }
}))

vi.mock('@/app/api/listeners.api', () => ({
	default: { getListeners: mockGetListeners }
}))

vi.mock('@/app/api/nodes.api', () => ({
	default: { getNodes: mockGetNodes }
}))

vi.mock('@/app/api/templates.api', () => ({
	default: {
		getTemplates: mockGetTemplates,
		getTemplateById: vi.fn()
	}
}))

vi.mock('@/app/api/pipelines.api', () => ({
	default: { getPipelines: mockGetPipelines }
}))

vi.mock('@/app/api/users.api', () => ({
	default: {
		getUsers: mockGetUsers,
		getUserSummary: mockGetUserSummary
	}
}))

vi.mock('@/app/api/processors.api', () => ({
	default: { get: mockGetProcessors }
}))

import { useEndpointsStore } from '@/stores/endpoints.store'
import { useHostsStore } from '@/stores/hosts.store'
import { useItemsStore } from '@/stores/items.store'
import { usePipelineStore } from '@/stores/pipelines.store'
import { useProcessorStore } from '@/stores/processors.store'
import { useTemplatesStore } from '@/stores/templates.store'
import { useUsersStore } from '@/stores/users.store'

describe('store error isolation and stale-request hardening', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
		vi.spyOn(console, 'error').mockImplementation(() => {})
	})

	it('does not clear or overwrite table error from selection fetchers in endpoints, hosts, and items stores', async () => {
		const endpointsStore = useEndpointsStore()
		endpointsStore.error = 'Table failed'
		mockGetHosts.mockRejectedValueOnce(new Error('Dropdown failed'))
		await endpointsStore.fetchHosts()
		expect(endpointsStore.error).toBe('Table failed')

		endpointsStore.error = null
		mockGetHosts.mockRejectedValueOnce(new Error('Dropdown failed'))
		await endpointsStore.fetchHosts()
		expect(endpointsStore.error).toBeNull()

		const hostsStore = useHostsStore()
		hostsStore.error = 'Hosts table failed'
		mockGetTemplates.mockResolvedValueOnce({ success: true, data: { templates: [] } })
		mockGetNodes.mockRejectedValueOnce(new Error('Nodes failed'))
		await Promise.all([hostsStore.fetchFilterTemplates(), hostsStore.fetchNodes()])
		expect(hostsStore.error).toBe('Hosts table failed')

		const itemsStore = useItemsStore()
		itemsStore.error = 'Items table failed'
		mockGetHosts.mockResolvedValueOnce({ success: true, data: { hosts: [] } })
		mockGetNodes.mockRejectedValueOnce(new Error('Nodes failed'))
		mockGetTemplates.mockRejectedValueOnce(new Error('Templates failed'))
		await Promise.all([
			itemsStore.fetchHosts(),
			itemsStore.fetchNodes(),
			itemsStore.fetchFilterTemplates()
		])
		expect(itemsStore.error).toBe('Items table failed')
	})

	it('ignores stale fetchTemplates responses and resets pagination limit/rows on resetFilter', async () => {
		const store = useTemplatesStore()
		let resolveFirst!: (val: any) => void
		mockGetTemplates
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve
					})
			)
			.mockResolvedValueOnce({
				success: true,
				data: { templates: [{ template_id: 't2', name: 'New' }], total: 1 }
			})

		const first = store.fetchTemplates()
		const second = store.fetchTemplates()
		await second
		resolveFirst({
			success: true,
			data: { templates: [{ template_id: 't1', name: 'Stale' }], total: 99 }
		})
		await first

		expect(store.templates.map((t) => t.template_id)).toEqual(['t2'])
		expect(store.pagination.totalRecords).toBe(1)

		store.filter.limit = 50
		store.pagination.rows = 50
		store.resetFilter()
		expect(store.filter.limit).toBe(10)
		expect(store.pagination.rows).toBe(10)
	})

	it('ignores stale fetchPipelines responses and resets pagination limit/rows on resetFilter', async () => {
		const store = usePipelineStore()
		let resolveFirst!: (val: any) => void
		mockGetPipelines
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve
					})
			)
			.mockResolvedValueOnce({
				success: true,
				data: {
					pipelines: [{ pipeline_id: 'p2', name: 'New', adm_status: 1, visibility: 1 }],
					total: 1
				}
			})

		const first = store.fetchPipelines()
		const second = store.fetchPipelines()
		await second
		resolveFirst({
			success: true,
			data: {
				pipelines: [{ pipeline_id: 'p1', name: 'Stale', adm_status: 0, visibility: 0 }],
				total: 50
			}
		})
		await first

		expect(store.pipelines.map((p) => p.id)).toEqual(['p2'])
		expect(store.pagination.totalRecords).toBe(1)

		store.filter.limit = 25
		store.pagination.rows = 25
		store.resetFilter()
		expect(store.filter.limit).toBe(10)
		expect(store.pagination.rows).toBe(10)
	})

	it('ignores stale fetchUsers responses and resets pagination limit/rows on resetFilter', async () => {
		const store = useUsersStore()
		mockGetUserSummary.mockResolvedValue({ success: true, data: {} })
		let resolveFirst!: (val: any) => void
		mockGetUsers
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve
					})
			)
			.mockResolvedValueOnce({
				success: true,
				data: { users: [{ user_id: 'u2', username: 'latest' }], total: 1 }
			})

		const first = store.fetchUsers()
		const second = store.fetchUsers()
		await second
		resolveFirst({
			success: true,
			data: { users: [{ user_id: 'u1', username: 'stale' }], total: 20 }
		})
		await first

		expect(store.users.map((u) => u.username)).toEqual(['latest'])
		expect(store.pagination.totalRecords).toBe(1)

		store.filter.limit = 50
		store.pagination.rows = 50
		store.resetFilter()
		expect(store.filter.limit).toBe(10)
		expect(store.pagination.rows).toBe(10)
	})

	it('ignores stale fetchProcessors responses and exposes resetFilter', async () => {
		const store = useProcessorStore()
		let resolveFirst!: (val: any) => void
		mockGetProcessors
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve
					})
			)
			.mockResolvedValueOnce({
				success: true,
				data: { processors: [{ processor_id: 'pr2', name: 'New' }], total: 1 }
			})

		const first = store.fetchProcessors()
		const second = store.fetchProcessors()
		await second
		resolveFirst({
			success: true,
			data: { processors: [{ processor_id: 'pr1', name: 'Stale' }], total: 10 }
		})
		await first

		expect(store.processors.map((p) => p.processor_id)).toEqual(['pr2'])
		expect(store.pagination.totalRecords).toBe(1)

		store.filter.name = 'abc'
		store.filter.limit = 50
		store.pagination.rows = 50
		store.resetFilter()
		expect(store.filter.name).toBeUndefined()
		expect(store.filter.limit).toBe(10)
		expect(store.pagination.rows).toBe(10)
	})
})
