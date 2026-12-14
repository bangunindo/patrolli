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
	mockReplace,
	globalStubs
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

import itemsApi from '@/app/api/items.api'
import { ITEM_HEALTH_FILTER_OPTIONS } from '@@/shared/constants/items.constant'
import { ITEM_HEALTH_FILTER_STATES } from '@@/shared/constants/items.constant'
import { useItemsStore } from '@/stores/items.store'
import AppTable from '@/components/app/AppTable.vue'
import ItemsFilterSidebar from '@/components/configuration/items/FilterSidebar.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import ItemIndex from '@/pages/configuration/item/index.vue'

describe('Items Filter', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Items Filter', () => {
		const findAutocompleteByPlaceholder = (
			wrapper: ReturnType<typeof mount>,
			placeholder: string
		) => {
			const match = wrapper
				.findAllComponents({ name: 'AppInputAutocomplete' })
				.find((comp) => comp.props('placeholder') === placeholder)
			expect(match, `Missing AppInputAutocomplete "${placeholder}"`).toBeDefined()
			return match!
		}

		it('should render search input, Filters toggle button with active count, toolbar Reset button, and ItemsFilterSidebar inside ItemsTable', async () => {
			const pageWrapper = mount(ItemIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const store = useItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const searchInput = wrapper.find('input[placeholder="Search by name..."]')
			expect(searchInput.exists()).toBe(true)

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))
			const findToolbarResetBtn = () =>
				wrapper
					.find('[data-testid="items-filter-toolbar"]')
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Reset')

			expect(findFilterBtn()).toBeDefined()
			expect(findFilterBtn()!.attributes('variant')).toBe('outline')
			expect(findToolbarResetBtn()).toBeUndefined()

			store.filter.name = 'cpu'
			store.filter.monitored_by = 'node-1'
			store.filter.adm_status = 1
			store.filter.types = ['snmp' as any]
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			expect(sidebar.exists()).toBe(true)
			expect(sidebar.props('desktopOpen')).toBe(true)

			const filterBtn = findFilterBtn()
			expect(filterBtn).toBeDefined()
			expect(filterBtn!.attributes('variant')).toBe('default')
			expect(filterBtn!.text()).toContain('3')

			const toolbarResetBtn = findToolbarResetBtn()
			expect(toolbarResetBtn).toBeDefined()

			const initialExpanded = filterBtn!.attributes('aria-expanded')
			await filterBtn!.trigger('click')
			expect(filterBtn!.attributes('aria-expanded')).toBe(
				initialExpanded === 'true' ? 'false' : 'true'
			)

			fetchItemsSpy.mockClear()
			await toolbarResetBtn!.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.states).toBeUndefined()
			expect(store.filter.monitored_by).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.endpoint_ids).toBeUndefined()
			expect(store.filter.listener_ids).toBeUndefined()
			expect(store.filter.template_ids).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(findToolbarResetBtn()).toBeUndefined()
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)

			pageWrapper.unmount()
			wrapper.unmount()
		})

		it('should render all 9 filters grouped into Monitoring, Scope, and Metadata in ItemsFilterSidebar and defer applying until Apply is clicked', async () => {
			const wrapper = mount(ItemsFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					nodes: [
						{
							node_id: 'node-1',
							name: 'Node 1',
							value: 'node-1',
							label: 'Node 1'
						} as any
					],
					types: [{ label: 'SNMP', value: 'snmp' as any }],
					hosts: [],
					endpoints: [],
					listeners: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			expect(wrapper.text()).toContain('Monitoring')
			expect(wrapper.text()).toContain('Scope')
			expect(wrapper.text()).toContain('Metadata')

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(8)

			const nodeFilter = findAutocompleteByPlaceholder(wrapper, 'All Nodes')
			expect(nodeFilter.props('subLabelKey')).toBe('cluster_name')
			expect(nodeFilter.props('multiple')).toBe(false)
			expect(nodeFilter.props('clearable')).toBe(true)

			const statusFilter = findAutocompleteByPlaceholder(wrapper, 'All Status')
			expect(statusFilter.props('multiple')).toBe(false)
			expect(statusFilter.props('clearable')).toBe(true)

			const healthFilter = findAutocompleteByPlaceholder(wrapper, 'All Health')
			expect(healthFilter.props('showSelectedBadges')).toBe(true)
			expect(healthFilter.props('multiple')).toBe(true)
			expect(healthFilter.props('remote')).toBe(false)
			expect(healthFilter.props('clearable')).toBe(true)
			expect(healthFilter.props('options')).toEqual(ITEM_HEALTH_FILTER_OPTIONS)
			expect(
				(healthFilter.props('options') as Array<{ value: string }>).map((o) => o.value)
			).toEqual([...ITEM_HEALTH_FILTER_STATES])
			expect(
				(healthFilter.props('options') as Array<{ value: string }>).some(
					(o) => o.value === 'unknown'
				)
			).toBe(false)

			const typesFilter = findAutocompleteByPlaceholder(wrapper, 'All Types')
			expect(typesFilter.props('showSelectedBadges')).toBe(true)
			expect(typesFilter.props('multiple')).toBe(true)
			expect(typesFilter.props('remote')).toBe(false)
			expect(typesFilter.props('clearable')).toBe(true)

			const hostsFilter = findAutocompleteByPlaceholder(wrapper, 'All Hosts')
			expect(hostsFilter.props('subLabelKey')).toBe('cluster_name')
			expect(hostsFilter.props('showSelectedBadges')).toBe(true)
			expect(hostsFilter.props('multiple')).toBe(true)
			expect(hostsFilter.props('remote')).toBe(true)
			expect(hostsFilter.props('clearable')).toBe(true)

			const endpointsFilter = findAutocompleteByPlaceholder(wrapper, 'All Endpoints')
			expect(endpointsFilter.props('subLabelKey')).toBe('cluster_name')
			expect(endpointsFilter.props('showSelectedBadges')).toBe(true)
			expect(endpointsFilter.props('multiple')).toBe(true)
			expect(endpointsFilter.props('remote')).toBe(true)
			expect(endpointsFilter.props('clearable')).toBe(true)

			const listenersFilter = findAutocompleteByPlaceholder(wrapper, 'All Listeners')
			expect(listenersFilter.props('subLabelKey')).toBe('cluster_name')
			expect(listenersFilter.props('showSelectedBadges')).toBe(true)
			expect(listenersFilter.props('multiple')).toBe(true)
			expect(listenersFilter.props('remote')).toBe(true)
			expect(listenersFilter.props('clearable')).toBe(true)

			const templatesFilter = findAutocompleteByPlaceholder(wrapper, 'All Templates')
			expect(templatesFilter.props('subLabelKey')).toBe('cluster_name')
			expect(templatesFilter.props('showSelectedBadges')).toBe(true)
			expect(templatesFilter.props('multiple')).toBe(true)
			expect(templatesFilter.props('remote')).toBe(true)
			expect(templatesFilter.props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
			expect(labelsFilter.props('showSelectedBadges')).toBe(true)

			const findApplyButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			expect(findApplyButton().attributes('disabled')).toBeDefined()
			expect(findResetButton().attributes('disabled')).toBeDefined()

			await nodeFilter.vm.$emit('update:modelValue', 'node-1')
			await statusFilter.vm.$emit('update:modelValue', 1)
			await typesFilter.vm.$emit('update:modelValue', ['snmp', 'http'])
			await endpointsFilter.vm.$emit('update:modelValue', ['ep-123', 'ep-456'])
			await listenersFilter.vm.$emit('update:modelValue', ['ls-111', 'ls-222'])
			await templatesFilter.vm.$emit('update:modelValue', ['tmpl-1', 'tmpl-2'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(findApplyButton().attributes('disabled')).toBeUndefined()
			expect(findResetButton().attributes('disabled')).toBeUndefined()

			await hostsFilter.vm.$emit('search', 'alpha')
			await endpointsFilter.vm.$emit('search', 'router')
			await listenersFilter.vm.$emit('search', 'trap')
			await templatesFilter.vm.$emit('search', 'linux')

			expect(wrapper.emitted('search-hosts')).toEqual([['alpha', []]])
			expect(wrapper.emitted('search-endpoints')).toEqual([
				['router', undefined, ['ep-123', 'ep-456']]
			])
			expect(wrapper.emitted('search-listeners')).toEqual([['trap', ['ls-111', 'ls-222']]])
			expect(wrapper.emitted('search-templates')).toEqual([['linux', ['tmpl-1', 'tmpl-2']]])

			await findApplyButton().trigger('click')
			expect(wrapper.emitted('apply')).toEqual([
				[
					{
						monitored_by: 'node-1',
						adm_status: 1,
						states: undefined,
						types: ['snmp', 'http'],
						host_ids: undefined,
						endpoint_ids: ['ep-123', 'ep-456'],
						listener_ids: ['ls-111', 'ls-222'],
						template_ids: ['tmpl-1', 'tmpl-2'],
						labels: '{"env":"prod"}'
					}
				]
			])

			await findResetButton().trigger('click')
			expect(wrapper.emitted('reset')).toHaveLength(1)

			wrapper.unmount()
		})

		it('should handle draft mutual exclusion with hints, switch to getItemsByState on Apply, and disable Name sort', async () => {
			const store = useItemsStore()
			const getItemsSpy = vi.spyOn(itemsApi, 'getItems').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { items: [], total: 0 }
			})
			const getItemsByStateSpy = vi.spyOn(itemsApi, 'getItemsByState').mockResolvedValue({
				status_code: 200,
				success: true,
				data: {
					items: [{ item_id: 'item-1', name: 'CPU' } as any],
					total: 1,
					unreachable_nodes: []
				}
			})

			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const nodeFilter = findAutocompleteByPlaceholder(sidebar, 'All Nodes')
			const statusFilter = findAutocompleteByPlaceholder(sidebar, 'All Status')
			const healthFilter = findAutocompleteByPlaceholder(sidebar, 'All Health')
			const typesFilter = findAutocompleteByPlaceholder(sidebar, 'All Types')
			const hostsFilter = findAutocompleteByPlaceholder(sidebar, 'All Hosts')
			const endpointsFilter = findAutocompleteByPlaceholder(sidebar, 'All Endpoints')
			const listenersFilter = findAutocompleteByPlaceholder(sidebar, 'All Listeners')
			const templatesFilter = findAutocompleteByPlaceholder(sidebar, 'All Templates')
			const labelsFilter = sidebar.findComponent({ name: 'AppFilterLabels' })
			const appTable = wrapper.findComponent(AppTable)

			const findApplyButton = () =>
				sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			const findSidebarResetButton = () =>
				sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			// Enable sorting first to verify applying Health clears it
			getItemsSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'name', order: 'asc' })
			await flushPromises()
			expect(store.filter.order_by).toBe('name')
			expect(store.filter.order_dir).toBe('asc')
			expect(getItemsSpy).toHaveBeenCalledTimes(1)

			// Draft incompatible filter disables Health and shows hint without fetching
			expect(sidebar.find('[data-testid="items-health-filter-hint"]').exists()).toBe(false)
			await statusFilter.vm.$emit('update:modelValue', 1)
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(true)
			expect(sidebar.find('[data-testid="items-health-filter-hint"]').text()).toContain(
				'Clear Status, Templates, or Labels'
			)
			await statusFilter.vm.$emit('update:modelValue', '')
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(false)
			expect(sidebar.find('[data-testid="items-health-filter-hint"]').exists()).toBe(false)

			// Select Health alongside supported filters in draft
			getItemsSpy.mockClear()
			getItemsByStateSpy.mockClear()
			store.filter.name = 'cpu'
			await nodeFilter.vm.$emit('update:modelValue', 'node-1')
			await typesFilter.vm.$emit('update:modelValue', ['snmp'])
			await hostsFilter.vm.$emit('update:modelValue', ['host-1'])
			await endpointsFilter.vm.$emit('update:modelValue', ['ep-1'])
			await listenersFilter.vm.$emit('update:modelValue', ['ls-1'])
			await healthFilter.vm.$emit('update:modelValue', ['failing', 'stale'])
			await flushPromises()

			// Draft mutual exclusion: incompatible filters are disabled with hint, store not mutated yet
			expect(statusFilter.props('disabled')).toBe(true)
			expect(templatesFilter.props('disabled')).toBe(true)
			expect(labelsFilter.props('disabled')).toBe(true)
			expect(healthFilter.props('disabled')).toBe(false)
			expect(sidebar.find('[data-testid="items-health-filter-hint"]').text()).toContain(
				'Clear Collection Health'
			)
			expect(store.filter.states).toBeUndefined()
			expect(getItemsByStateSpy).not.toHaveBeenCalled()

			// Apply executes getItemsByState and clears Name sort
			await findApplyButton().trigger('click')
			await flushPromises()

			expect(store.filter.states).toEqual(['failing', 'stale'])
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(getItemsSpy).not.toHaveBeenCalled()
			expect(getItemsByStateSpy).toHaveBeenCalledTimes(1)
			expect(getItemsByStateSpy).toHaveBeenCalledWith(
				{
					states: ['failing', 'stale'],
					name: 'cpu',
					monitored_by: 'node-1',
					types: ['snmp'],
					host_ids: ['host-1'],
					endpoint_ids: ['ep-1'],
					listener_ids: ['ls-1'],
					limit: 10,
					offset: 0
				},
				undefined
			)
			expect(store.items.map((i: any) => i.item_id)).toEqual(['item-1'])
			expect(store.pagination.totalRecords).toBe(1)

			const columns = appTable.vm.$attrs.columns as Array<{ key: string; sortable?: boolean }>
			expect(columns.find((c) => c.key === 'name')?.sortable).toBe(false)

			// Sort events are ignored while Health filter is active
			getItemsByStateSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'name', order: 'desc' })
			await flushPromises()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(getItemsByStateSpy).not.toHaveBeenCalled()

			// Clearing Health filter and clicking Apply re-enables incompatible filters & Name sort
			getItemsSpy.mockClear()
			getItemsByStateSpy.mockClear()
			await healthFilter.vm.$emit('update:modelValue', [])
			await flushPromises()
			expect(statusFilter.props('disabled')).toBe(false)
			expect(templatesFilter.props('disabled')).toBe(false)
			expect(labelsFilter.props('disabled')).toBe(false)

			await findApplyButton().trigger('click')
			await flushPromises()

			expect(store.filter.states).toBeUndefined()
			const restoredColumns = appTable.vm.$attrs.columns as Array<{
				key: string
				sortable?: boolean
			}>
			expect(restoredColumns.find((c) => c.key === 'name')?.sortable).toBe(true)
			expect(getItemsByStateSpy).not.toHaveBeenCalled()
			expect(getItemsSpy).toHaveBeenCalledTimes(1)

			// Sidebar Reset clears Health filter when active
			await healthFilter.vm.$emit('update:modelValue', ['ok'])
			await findApplyButton().trigger('click')
			await flushPromises()
			expect(store.filter.states).toEqual(['ok'])

			await findSidebarResetButton().trigger('click')
			await flushPromises()
			expect(store.filter.states).toBeUndefined()

			wrapper.unmount()
		})

		it('should chain host filter with endpoint options in draft, prune mismatched endpoints, and defer fetchItems until Apply', async () => {
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			store.selection.endpoints = [
				{
					endpoint_id: 'ep-a1',
					host_id: 'host-1',
					host_name: 'Host Alpha',
					name: 'EP Alpha 1',
					adm_status: 1,
					last_updated: '',
					label: 'EP Alpha 1',
					value: 'ep-a1'
				},
				{
					endpoint_id: 'ep-b1',
					host_id: 'host-2',
					host_name: 'Host Beta',
					name: 'EP Beta 1',
					adm_status: 1,
					last_updated: '',
					label: 'EP Beta 1',
					value: 'ep-b1'
				}
			]
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const hostsFilter = findAutocompleteByPlaceholder(sidebar, 'All Hosts')
			const endpointsFilter = findAutocompleteByPlaceholder(sidebar, 'All Endpoints')
			const applyBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			const resetBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			await endpointsFilter.vm.$emit('update:modelValue', ['ep-a1', 'ep-b1'])
			await flushPromises()

			fetchEndpointsSpy.mockClear()
			fetchItemsSpy.mockClear()

			// Selecting host-1 in draft prunes ep-b1, keeps ep-a1, refetches endpoints, and does NOT fetchItems yet
			await hostsFilter.vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()

			expect(store.filter.host_ids).toBeUndefined()
			expect(fetchItemsSpy).not.toHaveBeenCalled()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				['host-1'],
				['ep-a1']
			)

			// Searching endpoints while host-1 is in draft forwards draft host_ids and pruned endpoint_ids
			fetchEndpointsSpy.mockClear()
			await endpointsFilter.vm.$emit('search', 'alpha')
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				'alpha',
				['host-1'],
				['ep-a1']
			)

			// Applying commits host-1 and pruned ep-a1 to store and triggers fetchItems once
			await applyBtn.trigger('click')
			await flushPromises()
			expect(store.filter.host_ids).toEqual(['host-1'])
			expect(store.filter.endpoint_ids).toEqual(['ep-a1'])
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)

			// Resetting an unsaved host draft resyncs endpoints
			await resetBtn.trigger('click')
			await flushPromises()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.endpoint_ids).toBeUndefined()

			fetchEndpointsSpy.mockClear()
			await hostsFilter.vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()
			fetchEndpointsSpy.mockClear()
			await resetBtn.trigger('click')
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(undefined, undefined, undefined)

			wrapper.unmount()
		})

		it('should hydrate states from URL and resolve conflicting DB-only params in favor of states', async () => {
			mockRoute.query = {
				states: 'failing,stale',
				adm_status: '1',
				template_ids: 'tmpl-1',
				labels: '{"env":"prod"}',
				order_by: 'name',
				order_dir: 'asc'
			}
			const store = useItemsStore()
			const getItemsSpy = vi.spyOn(itemsApi, 'getItems')
			const getItemsByStateSpy = vi.spyOn(itemsApi, 'getItemsByState').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { items: [], total: 0 }
			})

			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			expect(store.filter.states).toEqual(['failing', 'stale'])
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.template_ids).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(mockReplace).toHaveBeenCalledWith({
				query: { states: 'failing,stale' }
			})
			expect(getItemsSpy).not.toHaveBeenCalled()
			expect(getItemsByStateSpy).toHaveBeenCalledTimes(1)

			wrapper.unmount()
		})

		it('should reset itemsStore filter and query state on unmount without extra fetch', async () => {
			const store = useItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemIndex, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			store.filter.adm_status = 1
			store.filter.states = ['failing']
			store.filter.monitored_by = 'node-1'
			store.filter.labels = '{"env":"prod"}'
			store.filter.types = ['snmp' as any]
			store.filter.host_ids = ['host-1']
			store.filter.endpoint_ids = ['ep-123']
			store.filter.listener_ids = ['ls-111']
			store.filter.name = 'cpu'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			const initialLimit = store.filter.limit

			fetchItemsSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.states).toBeUndefined()
			expect(store.filter.monitored_by).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.endpoint_ids).toBeUndefined()
			expect(store.filter.listener_ids).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.exclusivity).toEqual(['host', 'template_on_host'])
			expect(store.filter.collect_item_stats).toBe(false)
			expect(store.filter.limit).toBe(initialLimit)
			expect(fetchItemsSpy).not.toHaveBeenCalled()
		})

		it('should refetch unfiltered endpoints when toolbar Reset clears a draft-only host filter', async () => {
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			store.filter.name = 'cpu'
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })
			const hostsAutocomplete = autocompletes[4]
			expect(hostsAutocomplete.props('label')).toBe('Hosts')

			fetchEndpointsSpy.mockClear()
			fetchItemsSpy.mockClear()

			await hostsAutocomplete.vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				['host-1'],
				undefined
			)

			fetchEndpointsSpy.mockClear()
			const toolbarResetBtn = wrapper
				.find('[data-testid="items-filter-toolbar"]')
				.findAll('button')
				.find((btn) => btn.text().trim() === 'Reset')!
			expect(toolbarResetBtn).toBeDefined()

			await toolbarResetBtn.trigger('click')
			await flushPromises()

			expect(fetchEndpointsSpy).toHaveBeenCalledWith(undefined, undefined, undefined)
			expect(hostsAutocomplete.props('modelValue')).toEqual([])
			expect(store.filter.name).toBeUndefined()
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)

			wrapper.unmount()
		})

		it('should refetch unfiltered endpoints on external route change after a draft-only host filter and avoid redundant refetches afterward', async () => {
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })
			const hostsAutocomplete = autocompletes[4]
			expect(hostsAutocomplete.props('label')).toBe('Hosts')

			fetchEndpointsSpy.mockClear()

			await hostsAutocomplete.vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				['host-1'],
				undefined
			)

			fetchEndpointsSpy.mockClear()
			mockRoute.query = { adm_status: '1' }
			await flushPromises()

			expect(fetchEndpointsSpy).toHaveBeenCalledTimes(1)
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				undefined,
				undefined
			)
			expect(hostsAutocomplete.props('modelValue')).toEqual([])

			fetchEndpointsSpy.mockClear()
			mockRoute.query = { adm_status: '0' }
			await flushPromises()

			expect(fetchEndpointsSpy).not.toHaveBeenCalled()

			wrapper.unmount()
		})

		it('should not refetch endpoints redundantly on sidebar Reset when draft already cleared applied host_ids', async () => {
			mockRoute.query = { host_ids: 'host-1' }
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(ItemsTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const sidebar = wrapper.findComponent(ItemsFilterSidebar)
			const hostsAutocomplete = sidebar
				.findAllComponents({ name: 'AppInputAutocomplete' })
				.find((comp) => comp.props('placeholder') === 'All Hosts')!
			const resetBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			fetchEndpointsSpy.mockClear()
			await hostsAutocomplete.vm.$emit('update:modelValue', [])
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledTimes(1)
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				undefined,
				undefined
			)

			fetchEndpointsSpy.mockClear()
			await resetBtn.trigger('click')
			await flushPromises()
			expect(fetchEndpointsSpy).not.toHaveBeenCalled()
			expect(store.filter.host_ids).toBeUndefined()

			wrapper.unmount()
		})
	})
})
