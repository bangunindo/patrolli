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

import { useEndpointsStore } from '@/stores/endpoints.store'
import EndpointFilterSidebar from '@/components/configuration/endpoint/FilterSidebar.vue'
import EndpointTable from '@/components/configuration/endpoint/Table.vue'
import EndpointIndex from '@/pages/configuration/endpoint/index.vue'

describe('Endpoints Filter', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Endpoints Filter', () => {
		it('should render search input, Filters toggle button with active count, toolbar Reset button, and EndpointFilterSidebar inside EndpointTable', async () => {
			const pageWrapper = mount(EndpointIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const store = useEndpointsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(EndpointTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const searchInput = wrapper.find('input[placeholder="Search by name..."]')
			expect(searchInput.exists()).toBe(true)

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))
			const findToolbarResetBtn = () =>
				wrapper
					.find('[data-testid="endpoint-filter-toolbar"]')
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Reset')

			expect(findFilterBtn()).toBeDefined()
			expect(findFilterBtn()!.attributes('variant')).toBe('outline')
			expect(findToolbarResetBtn()).toBeUndefined()

			store.filter.name = 'router'
			store.filter.adm_status = 1
			store.filter.types = ['snmp_v2c' as any]
			await flushPromises()

			const sidebar = wrapper.findComponent(EndpointFilterSidebar)
			expect(sidebar.exists()).toBe(true)
			expect(sidebar.props('desktopOpen')).toBe(true)

			const filterBtn = findFilterBtn()
			expect(filterBtn).toBeDefined()
			expect(filterBtn!.attributes('variant')).toBe('default')
			expect(filterBtn!.text()).toContain('2')

			const toolbarResetBtn = findToolbarResetBtn()
			expect(toolbarResetBtn).toBeDefined()

			const initialExpanded = filterBtn!.attributes('aria-expanded')
			await filterBtn!.trigger('click')
			expect(filterBtn!.attributes('aria-expanded')).toBe(
				initialExpanded === 'true' ? 'false' : 'true'
			)

			fetchEndpointsSpy.mockClear()
			await toolbarResetBtn!.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(findToolbarResetBtn()).toBeUndefined()
			expect(fetchEndpointsSpy).toHaveBeenCalledTimes(1)
		})

		it('should render Status, Types, and Hosts in EndpointFilterSidebar and defer applying until Apply is clicked', async () => {
			const wrapper = mount(EndpointFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					types: [
						{ label: 'SNMP_V2C', value: 'snmp_v2c' as any },
						{ label: 'HTTP', value: 'http' as any }
					],
					hosts: [
						{
							host_id: 'host-1',
							name: 'Host Alpha',
							value: 'host-1',
							label: 'Host Alpha'
						} as any
					]
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(3)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('showSelectedBadges')).toBe(true)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			expect(autocompletes[2].props('placeholder')).toBe('All Hosts')
			expect(autocompletes[2].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[2].props('showSelectedBadges')).toBe(true)
			expect(autocompletes[2].props('multiple')).toBe(true)
			expect(autocompletes[2].props('remote')).toBe(true)
			expect(autocompletes[2].props('clearable')).toBe(true)

			const findApplyButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			expect(findApplyButton().attributes('disabled')).toBeDefined()
			expect(findResetButton().attributes('disabled')).toBeDefined()

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['snmp_v2c', 'http'])
			await autocompletes[2].vm.$emit('update:modelValue', ['host-1', 'host-2'])
			await flushPromises()

			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(findApplyButton().attributes('disabled')).toBeUndefined()
			expect(findResetButton().attributes('disabled')).toBeUndefined()

			await autocompletes[2].vm.$emit('search', 'alpha')
			expect(wrapper.emitted('search-hosts')).toEqual([['alpha', ['host-1', 'host-2']]])

			await findApplyButton().trigger('click')
			expect(wrapper.emitted('apply')).toEqual([
				[
					{
						adm_status: 1,
						types: ['snmp_v2c', 'http'],
						host_ids: ['host-1', 'host-2']
					}
				]
			])

			await findResetButton().trigger('click')
			expect(wrapper.emitted('reset')).toHaveLength(1)
		})

		it('should apply sidebar filters to endpointsStore on Apply and reset only sidebar filters while preserving name', async () => {
			const store = useEndpointsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(EndpointTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			fetchEndpointsSpy.mockClear()

			const sidebar = wrapper.findComponent(EndpointFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await autocompletes[1].vm.$emit('update:modelValue', ['snmp_v2c', 'http'])
			await autocompletes[2].vm.$emit('update:modelValue', ['host-1', 'host-2'])
			await flushPromises()

			// Draft changes must not mutate store or refetch until Apply is clicked
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(fetchEndpointsSpy).not.toHaveBeenCalled()

			await autocompletes[2].vm.$emit('search', 'alpha')
			await flushPromises()
			expect(fetchHostsSpy).toHaveBeenCalledWith(undefined, 'alpha', ['host-1', 'host-2'])

			store.pagination.currentPage = 2
			store.filter.offset = 10
			store.filter.name = 'router'

			const applyBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			await applyBtn.trigger('click')
			await flushPromises()

			expect(store.filter.adm_status).toBe(0)
			expect(store.filter.types).toEqual(['snmp_v2c', 'http'])
			expect(store.filter.host_ids).toEqual(['host-1', 'host-2'])
			expect(store.filter.name).toBe('router')
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchEndpointsSpy).toHaveBeenCalledTimes(1)

			fetchEndpointsSpy.mockClear()
			const resetBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!
			await resetBtn.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBe('router')
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchEndpointsSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset endpointsStore filter and query state on unmount without extra fetch', async () => {
			const store = useEndpointsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(EndpointIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			store.filter.adm_status = 1
			store.filter.types = ['snmp_v2c' as any]
			store.filter.host_ids = ['host-1']
			store.filter.name = 'router'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			const initialLimit = store.filter.limit

			fetchEndpointsSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(fetchEndpointsSpy).not.toHaveBeenCalled()
		})
	})
})
