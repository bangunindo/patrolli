// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import '@/prototypes/string.prototype'
import {
	resetConfigurationFilterTestContext,
	mockRoute,
	globalStubs,
	mockReplace
} from './helpers/configuration-filters.setup'

vi.stubGlobal('definePageMeta', vi.fn())

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		push: vi.fn(),
		replace: mockReplace
	})
}))

vi.mock('@/app/services/http.service', async () => {
	const { createHttpServiceMock } = await import('./helpers/configuration-filters.setup')
	return createHttpServiceMock()
})

vi.mock('@/app/api/hosts.api', async () => {
	const { createHostsApiMock } = await import('./helpers/configuration-filters.setup')
	return createHostsApiMock()
})

import appHelper from '@/app/helpers/app.helper'
import endpointsApi from '@/app/api/endpoints.api'
import hostsApi from '@/app/api/hosts.api'
import itemsApi from '@/app/api/items.api'
import listenersApi from '@/app/api/listeners.api'
import nodesApi from '@/app/api/nodes.api'
import sinksApi from '@/app/api/sinks.api'
import templatesApi from '@/app/api/templates.api'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { useHostsStore } from '@/stores/hosts.store'
import { useListenerStore } from '@/stores/listeners.store'
import { useItemsStore } from '@/stores/items.store'
import { useSinksStore } from '@/stores/sinks.store'
import { useTemplateItemsStore } from '@/stores/template-items.store'
import EndpointForm from '@/components/configuration/endpoint/Form.vue'
import EndpointTable from '@/components/configuration/endpoint/Table.vue'
import HostFilterSidebar from '@/components/configuration/host/FilterSidebar.vue'
import HostTable from '@/components/configuration/host/Table.vue'
import ItemsFilterSidebar from '@/components/configuration/items/FilterSidebar.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import ListenerTable from '@/components/configuration/listener/Table.vue'
import SinkTable from '@/components/configuration/sinks/Table.vue'
import TemplateItemsTable from '@/components/configuration/template-items/Table.vue'

describe('Configuration Filter Regressions', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Review Fix Regressions', () => {
		it('should not call endpointsStore.fetchHosts when mounting EndpointForm', async () => {
			const store = useEndpointsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')

			mount(EndpointForm, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			expect(fetchHostsSpy).not.toHaveBeenCalled()
		})

		it('should clear selection.hosts and ignore stale in-flight fetchHosts after resetFilter', async () => {
			const store = useEndpointsStore()
			let resolveHosts!: (value: any) => void
			vi.spyOn(hostsApi, 'getHosts').mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveHosts = resolve
					})
			)

			const pendingFetch = store.fetchHosts(undefined, 'alpha')
			expect(store.loading.hosts).toBe(true)

			store.resetFilter()
			expect(store.loading.hosts).toBe(false)
			expect(store.selection.hosts).toEqual([])

			resolveHosts({
				status_code: 200,
				success: true,
				data: {
					hosts: [{ host_id: 'host-stale', name: 'Stale Host' }]
				}
			})
			await pendingFetch

			expect(store.selection.hosts).toEqual([])
			expect(store.loading.hosts).toBe(false)
		})

		it('should pass undefined clusterURLs in TemplateItemsTable when cluster query is missing and [url] when resolved', async () => {
			const store = useTemplateItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems').mockResolvedValue(undefined)
			vi.spyOn(appHelper, 'getClusterValue').mockReturnValueOnce('')

			const wrapperEmpty = mount(TemplateItemsTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			expect(fetchItemsSpy).toHaveBeenCalledWith(undefined)
			wrapperEmpty.unmount()

			fetchItemsSpy.mockClear()
			mockRoute.query = { cluster: 'Cluster A' }
			vi.spyOn(appHelper, 'getClusterValue').mockReturnValueOnce('http://cluster-a.test')

			const wrapperWithCluster = mount(TemplateItemsTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			expect(fetchItemsSpy).toHaveBeenCalledWith(['http://cluster-a.test'])
			wrapperWithCluster.unmount()
		})

		it('should pass resolved clusterURLs from route.query.cluster in EndpointTable, ListenerTable, and SinkTable', async () => {
			mockRoute.query = { cluster: 'Cluster A' }
			vi.spyOn(appHelper, 'getClusterValue').mockReturnValue('http://cluster-a.test')

			const endpointsStore = useEndpointsStore()
			const listenersStore = useListenerStore()
			const sinksStore = useSinksStore()
			const fetchEndpointsSpy = vi
				.spyOn(endpointsStore, 'fetchEndpoints')
				.mockResolvedValue(undefined)
			const fetchListenersSpy = vi
				.spyOn(listenersStore, 'fetchListeners')
				.mockResolvedValue(undefined)
			const fetchSinksSpy = vi.spyOn(sinksStore, 'fetchSinks').mockResolvedValue(undefined)

			const epWrapper = mount(EndpointTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			const lsWrapper = mount(ListenerTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			const sinkWrapper = mount(SinkTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			expect(fetchEndpointsSpy).toHaveBeenCalledWith(['http://cluster-a.test'])
			expect(fetchListenersSpy).toHaveBeenCalledWith(['http://cluster-a.test'])
			expect(fetchSinksSpy).toHaveBeenCalledWith(['http://cluster-a.test'])

			epWrapper.unmount()
			lsWrapper.unmount()
			sinkWrapper.unmount()
		})

		it('should resolve cluster URLs via appHelper.getClusterUrls', () => {
			vi.spyOn(appHelper, 'getClusterValue').mockReturnValueOnce('')
			expect(appHelper.getClusterUrls(undefined)).toBeUndefined()

			vi.spyOn(appHelper, 'getClusterValue').mockReturnValueOnce('http://cluster-a.test')
			expect(appHelper.getClusterUrls('Cluster A')).toEqual(['http://cluster-a.test'])
		})

		it('should preserve activeClusterURLs on create/update refresh and clear on resetFilter for endpoints, listeners, and sinks stores', async () => {
			const clusterUrls = ['http://cluster-a.test']
			const endpointsStore = useEndpointsStore()
			const listenersStore = useListenerStore()
			const sinksStore = useSinksStore()

			const getEndpointsSpy = vi.spyOn(endpointsApi, 'getEndpoints').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { endpoints: [], total: 0 }
			} as any)
			vi.spyOn(endpointsApi, 'createEndpoint').mockResolvedValue({ success: true } as any)
			vi.spyOn(endpointsApi, 'updateEndpoint').mockResolvedValue({ success: true } as any)

			const getListenersSpy = vi.spyOn(listenersApi, 'getListeners').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { listeners: [], total: 0 }
			} as any)
			vi.spyOn(listenersApi, 'createListener').mockResolvedValue({ success: true } as any)
			vi.spyOn(listenersApi, 'updateListener').mockResolvedValue({ success: true } as any)

			const getSinksSpy = vi.spyOn(sinksApi, 'getSinks').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { sinks: [], total: 0 }
			} as any)
			vi.spyOn(sinksApi, 'createSink').mockResolvedValue({ success: true } as any)
			vi.spyOn(sinksApi, 'updateSink').mockResolvedValue({ success: true } as any)

			await endpointsStore.fetchEndpoints(clusterUrls)
			await listenersStore.fetchListeners(clusterUrls)
			await sinksStore.fetchSinks(clusterUrls)
			getEndpointsSpy.mockClear()
			getListenersSpy.mockClear()
			getSinksSpy.mockClear()

			await endpointsStore.createEndpoint({} as any, ['http://cluster-b.test'])
			await endpointsStore.updateEndpoint('ep-1', {} as any, ['http://cluster-b.test'])
			expect(getEndpointsSpy).toHaveBeenNthCalledWith(1, endpointsStore.filter, clusterUrls)
			expect(getEndpointsSpy).toHaveBeenNthCalledWith(2, endpointsStore.filter, clusterUrls)

			await listenersStore.createListener({} as any, ['http://cluster-b.test'])
			await listenersStore.updateListener('ls-1', {} as any, ['http://cluster-b.test'])
			expect(getListenersSpy).toHaveBeenNthCalledWith(1, listenersStore.filter, clusterUrls)
			expect(getListenersSpy).toHaveBeenNthCalledWith(2, listenersStore.filter, clusterUrls)

			await sinksStore.createSink({} as any, ['http://cluster-b.test'])
			await sinksStore.updateSink('sk-1', {} as any, ['http://cluster-b.test'])
			expect(getSinksSpy).toHaveBeenNthCalledWith(1, sinksStore.filter, clusterUrls)
			expect(getSinksSpy).toHaveBeenNthCalledWith(2, sinksStore.filter, clusterUrls)

			endpointsStore.resetFilter()
			listenersStore.resetFilter()
			sinksStore.resetFilter()
			getEndpointsSpy.mockClear()
			getListenersSpy.mockClear()
			getSinksSpy.mockClear()

			await endpointsStore.createEndpoint({} as any, ['http://cluster-b.test'])
			await listenersStore.createListener({} as any, ['http://cluster-b.test'])
			await sinksStore.createSink({} as any, ['http://cluster-b.test'])

			expect(getEndpointsSpy).toHaveBeenCalledWith(endpointsStore.filter, undefined)
			expect(getListenersSpy).toHaveBeenCalledWith(listenersStore.filter, undefined)
			expect(getSinksSpy).toHaveBeenCalledWith(sinksStore.filter, undefined)
		})

		it('should clear selection.nodes and ignore stale in-flight fetchNodes after hostsStore.resetFilter', async () => {
			const store = useHostsStore()
			let resolveNodes!: (value: any) => void
			vi.spyOn(nodesApi, 'getNodes').mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveNodes = resolve
					})
			)

			const pendingFetch = store.fetchNodes()
			expect(store.loading.nodes).toBe(true)

			store.resetFilter()
			expect(store.loading.nodes).toBe(false)
			expect(store.selection.nodes).toEqual([])

			resolveNodes({
				status_code: 200,
				success: true,
				data: {
					nodes: [{ node_id: 'node-stale', name: 'Stale Node' }]
				}
			})
			await pendingFetch

			expect(store.selection.nodes).toEqual([])
			expect(store.loading.nodes).toBe(false)
		})

		it('should chunk getTemplateById requests with max concurrency 5 in fetchFilterTemplates', async () => {
			const store = useHostsStore()
			vi.spyOn(templatesApi, 'getTemplates').mockResolvedValueOnce({
				status_code: 200,
				success: true,
				data: { templates: [], total: 0 }
			} as any)

			let active = 0
			let maxActive = 0
			const resolvers: Array<() => void> = []

			const getByIdSpy = vi
				.spyOn(templatesApi, 'getTemplateById')
				.mockImplementation((id: string) => {
					active++
					maxActive = Math.max(maxActive, active)
					return new Promise((resolve) => {
						resolvers.push(() => {
							active--
							resolve({
								status_code: 200,
								success: true,
								data: { template_id: id, name: `Template ${id}` }
							} as any)
						})
					})
				})

			const missingIds = ['t1', 't2', 't3', 't4', 't5', 't6', 't7']
			const fetchPromise = store.fetchFilterTemplates(undefined, undefined, missingIds)
			await flushPromises()

			expect(getByIdSpy).toHaveBeenCalledTimes(5)
			expect(maxActive).toBe(5)

			while (resolvers.length > 0) {
				resolvers.shift()!()
			}
			await flushPromises()

			expect(getByIdSpy).toHaveBeenCalledTimes(7)
			expect(maxActive).toBe(5)

			while (resolvers.length > 0) {
				resolvers.shift()!()
			}
			await fetchPromise

			expect(store.selection.filterTemplates).toHaveLength(7)
		})

		it('should refresh full endpoint options in ItemsTable when external navigation clears host_ids', async () => {
			mockRoute.query = { host_ids: 'host-1' }
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')

			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			expect(store.filter.host_ids).toEqual(['host-1'])
			fetchEndpointsSpy.mockClear()

			mockRoute.query = {}
			await flushPromises()

			expect(store.filter.host_ids).toBeUndefined()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				undefined,
				undefined
			)

			wrapper.unmount()
		})

		it('should discard unapplied draft.host_ids and resync ItemsFilterSidebar when external navigation changes route with unchanged appliedFilters', async () => {
			mockRoute.query = {}
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')

			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const hostsFilter = sidebar
				.findAllComponents({ name: 'AppInputAutocomplete' })
				.find((comp) => comp.props('placeholder') === 'All Hosts')!
			const findApplyButton = () =>
				sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!

			fetchEndpointsSpy.mockClear()
			await hostsFilter.vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()

			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				['host-1'],
				undefined
			)
			expect(hostsFilter.props('modelValue')).toEqual(['host-1'])
			expect(findApplyButton().attributes('disabled')).toBeUndefined()

			fetchEndpointsSpy.mockClear()
			mockRoute.query = { page: '2' }
			await flushPromises()

			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				undefined,
				undefined
			)
			expect(hostsFilter.props('modelValue')).toEqual([])
			expect(findApplyButton().attributes('disabled')).toBeDefined()

			wrapper.unmount()
		})

		it('should discard unapplied draft edits in HostFilterSidebar when external navigation changes route with unchanged appliedFilters', async () => {
			mockRoute.query = {}
			const wrapper = mount(HostTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const sidebar = wrapper.findComponent(HostFilterSidebar)
			const statusFilter = sidebar
				.findAllComponents({ name: 'AppInputAutocomplete' })
				.find((comp) => comp.props('placeholder') === 'All Status')!
			const findApplyButton = () =>
				sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!

			await statusFilter.vm.$emit('update:modelValue', 1)
			await flushPromises()

			expect(statusFilter.props('modelValue')).toBe(1)
			expect(findApplyButton().attributes('disabled')).toBeUndefined()

			mockRoute.query = { page: '2' }
			await flushPromises()

			expect(statusFilter.props('modelValue')).toBe('')
			expect(findApplyButton().attributes('disabled')).toBeDefined()

			wrapper.unmount()
		})

		it('should ignore stale fetchItems responses and clear all selection state on resetFilter', async () => {
			const store = useItemsStore()
			let resolveFirst!: (value: any) => void
			let resolveSecond!: (value: any) => void
			const getItemsSpy = vi
				.spyOn(itemsApi, 'getItems')
				.mockImplementationOnce(
					() =>
						new Promise((resolve) => {
							resolveFirst = resolve
						})
				)
				.mockImplementationOnce(
					() =>
						new Promise((resolve) => {
							resolveSecond = resolve
						})
				)

			const firstFetch = store.fetchItems()
			const secondFetch = store.fetchItems()

			resolveSecond({
				success: true,
				data: { items: [{ item_id: 'new-item', name: 'New' }], total: 1 }
			})
			await secondFetch

			resolveFirst({
				success: true,
				data: { items: [{ item_id: 'old-item', name: 'Old' }], total: 99 }
			})
			await firstFetch

			expect(store.items.map((i: any) => i.item_id)).toEqual(['new-item'])
			expect(store.pagination.totalRecords).toBe(1)
			expect(store.loading.table).toBe(false)

			store.selection.hosts = [{ host_id: 'h1', value: 'h1', label: 'H1' } as any]
			store.selection.endpoints = [{ endpoint_id: 'e1', value: 'e1', label: 'E1' } as any]
			store.selection.listeners = [{ listener_id: 'l1', value: 'l1', label: 'L1' } as any]
			store.loading.hosts = true
			store.loading.endpoints = true
			store.loading.listeners = true

			store.resetFilter()

			expect(store.selection.hosts).toBeUndefined()
			expect(store.selection.endpoints).toBeUndefined()
			expect(store.selection.listeners).toBeUndefined()
			expect(store.loading.hosts).toBe(false)
			expect(store.loading.endpoints).toBe(false)
			expect(store.loading.listeners).toBe(false)

			getItemsSpy.mockRestore()
		})
	})
})
