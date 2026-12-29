// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
	mockCreateHost,
	mockGetEndpoints,
	mockGetHosts,
	mockGetItems,
	mockGetListeners,
	mockGetLookupTables,
	mockGetNodes,
	mockGetTemplates,
	mockGetPipelines,
	mockGetSinks,
	mockGetUsers,
	mockGetUserSummary
} = vi.hoisted(() => ({
	mockCreateHost: vi.fn(),
	mockGetEndpoints: vi.fn(),
	mockGetHosts: vi.fn(),
	mockGetItems: vi.fn(),
	mockGetListeners: vi.fn(),
	mockGetLookupTables: vi.fn(),
	mockGetNodes: vi.fn(),
	mockGetTemplates: vi.fn(),
	mockGetPipelines: vi.fn(),
	mockGetSinks: vi.fn(),
	mockGetUsers: vi.fn(),
	mockGetUserSummary: vi.fn()
}))

vi.mock('@/app/api/endpoints.api', () => ({
	default: { getEndpoints: mockGetEndpoints }
}))

vi.mock('@/app/api/hosts.api', () => ({
	default: { getHosts: mockGetHosts, createHost: mockCreateHost }
}))

vi.mock('@/app/api/items.api', () => ({
	default: { getItems: mockGetItems }
}))

vi.mock('@/app/api/listeners.api', () => ({
	default: { getListeners: mockGetListeners }
}))

vi.mock('@/app/api/lookup-tables.api', () => ({
	default: { getLookupTables: mockGetLookupTables }
}))

vi.mock('@/app/api/sinks.api', () => ({
	default: { getSinks: mockGetSinks }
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

import { useEndpointsStore } from '@/stores/endpoints.store'
import { useHostsStore } from '@/stores/hosts.store'
import { useItemsStore } from '@/stores/items.store'
import { useListenerStore } from '@/stores/listeners.store'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { usePipelineStore } from '@/stores/pipelines.store'
import { useSinksStore } from '@/stores/sinks.store'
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
					pipelines: [{ pipeline_id: 'p2', name: 'New', adm_status: 1 }],
					total: 1
				}
			})

		const first = store.fetchPipelines()
		const second = store.fetchPipelines()
		await second
		resolveFirst({
			success: true,
			data: {
				pipelines: [{ pipeline_id: 'p1', name: 'Stale', adm_status: 0 }],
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

	describe.each([
		{
			name: 'items',
			mock: mockGetItems,
			row: { item_id: 'a' },
			setup: () => {
				const s = useItemsStore()
				return { store: s, fetch: s.fetchItems, list: () => s.items }
			}
		},
		{
			name: 'hosts',
			mock: mockGetHosts,
			row: { host_id: 'a' },
			setup: () => {
				const s = useHostsStore()
				return { store: s, fetch: s.fetchHosts, list: () => s.hosts }
			}
		},
		{
			name: 'endpoints',
			mock: mockGetEndpoints,
			row: { endpoint_id: 'a' },
			setup: () => {
				const s = useEndpointsStore()
				return { store: s, fetch: s.fetchEndpoints, list: () => s.endpoints }
			}
		},
		{
			name: 'listeners',
			mock: mockGetListeners,
			row: { listener_id: 'a' },
			setup: () => {
				const s = useListenerStore()
				return { store: s, fetch: s.fetchListeners, list: () => s.listeners }
			}
		},
		{
			name: 'sinks',
			mock: mockGetSinks,
			row: { sink_id: 'a' },
			setup: () => {
				const s = useSinksStore()
				return { store: s, fetch: s.fetchSinks, list: () => s.sinks }
			}
		},
		{
			name: 'templates',
			mock: mockGetTemplates,
			row: { template_id: 'a' },
			setup: () => {
				const s = useTemplatesStore()
				return { store: s, fetch: s.fetchTemplates, list: () => s.templates }
			}
		},
		{
			name: 'lookup_tables',
			mock: mockGetLookupTables,
			row: { lookup_table_id: 'a' },
			setup: () => {
				const s = useLookupTableStore()
				return { store: s, fetch: s.fetchLookupTables, list: () => s.lookupTables }
			}
		},
		{
			name: 'pipelines',
			mock: mockGetPipelines,
			row: { pipeline_id: 'a', name: 'A', adm_status: 1 },
			setup: () => {
				const s = usePipelineStore()
				return { store: s, fetch: s.fetchPipelines, list: () => s.pipelines }
			}
		},
		{
			name: 'users',
			mock: mockGetUsers,
			row: { user_id: 'a', username: 'a' },
			setup: () => {
				const s = useUsersStore()
				return { store: s, fetch: s.fetchUsers, list: () => s.users }
			}
		}
	])('$name list on cluster switch', ({ name, mock, row, setup }) => {
		const success = { success: true, data: { [name]: [row], total: 1 } }

		beforeEach(() => {
			mockGetUserSummary.mockResolvedValue({ success: true, data: {} })
		})

		it('drops the old rows on resetFilter and reports a failed load', async () => {
			const { store, fetch, list } = setup()
			mock.mockResolvedValueOnce(success)
			await fetch(['/a'])
			expect(list()).toHaveLength(1)
			expect(store.error).toBeNull()

			store.resetFilter()
			expect(list()).toEqual([])
			expect(store.pagination.totalRecords).toBe(0)

			// httpService.get resolves to undefined when a request fails
			mock.mockResolvedValueOnce(undefined)
			await fetch(['/b'])
			expect(list()).toEqual([])
			expect(store.error).toBe(`Failed to fetch ${name.replace('_', ' ')}`)
			expect(store.tableError).toBe(store.error)

			store.resetFilter()
			expect(store.tableError).toBeNull()
		})

		it('ignores a response that arrives after resetFilter', async () => {
			const { store, fetch, list } = setup()
			let resolve!: (val: any) => void
			mock.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
			const pending = fetch(['/a'])
			store.resetFilter()
			resolve(success)
			await pending
			expect(list()).toEqual([])
		})
	})

	it('does not report a failed create as a failed table load', async () => {
		const store = useHostsStore()
		mockCreateHost.mockRejectedValueOnce(new Error('invalid'))
		await expect(store.createHost({} as any, {} as any)).rejects.toThrow('invalid')
		expect(store.error).toBe('invalid')
		expect(store.tableError).toBeNull()
	})

	it('clears the user summary on resetFilter and ignores a stale one', async () => {
		const store = useUsersStore()
		mockGetUserSummary.mockResolvedValueOnce({ success: true, data: { total_user: 5 } })
		await store.fetchUserSummary()
		expect(store.stats.totalLogin).toBe(5)

		let resolve!: (val: any) => void
		mockGetUserSummary.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
		const pending = store.fetchUserSummary()
		store.resetFilter()
		resolve({ success: true, data: { total_user: 9 } })
		await pending
		expect(store.stats.totalLogin).toBe(0)
	})
})
