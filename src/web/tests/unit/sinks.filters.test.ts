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

import { useSinksStore } from '@/stores/sinks.store'
import SinkFilterSidebar from '@/components/configuration/sinks/FilterSidebar.vue'
import SinkTable from '@/components/configuration/sinks/Table.vue'
import SinkIndex from '@/pages/configuration/sink/index.vue'

describe('Sinks Filter', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Sinks Filter', () => {
		it('should render search input, Filters toggle button with active count, toolbar Reset button, and SinkFilterSidebar inside SinkTable', async () => {
			const pageWrapper = mount(SinkIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const searchInput = wrapper.find('input[placeholder="Search by name..."]')
			expect(searchInput.exists()).toBe(true)

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))
			const findToolbarResetBtn = () =>
				wrapper
					.find('[data-testid="sink-filter-toolbar"]')
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Reset')

			expect(findFilterBtn()).toBeDefined()
			expect(findFilterBtn()!.attributes('variant')).toBe('outline')
			expect(findToolbarResetBtn()).toBeUndefined()

			store.filter.name = 'events'
			store.filter.adm_status = 1
			store.filter.types = ['kafka' as any]
			store.filter.labels = '{"env":"prod"}'
			await flushPromises()

			const sidebar = wrapper.findComponent(SinkFilterSidebar)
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

			fetchSinksSpy.mockClear()
			await toolbarResetBtn!.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(findToolbarResetBtn()).toBeUndefined()
			expect(fetchSinksSpy).toHaveBeenCalledTimes(1)
		})

		it('should render Status, Types, and Labels in SinkFilterSidebar and defer applying until Apply is clicked', async () => {
			const wrapper = mount(SinkFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					types: [
						{ label: 'KAFKA', value: 'kafka' as any },
						{ label: 'CLICKHOUSE', value: 'clickhouse' as any }
					]
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(2)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('showSelectedBadges')).toBe(true)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
			expect(labelsFilter.props('showSelectedBadges')).toBe(true)
			expect(labelsFilter.props('clearable')).toBe(true)

			const findApplyButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')!

			expect(findApplyButton().attributes('disabled')).toBeDefined()
			expect(findResetButton().attributes('disabled')).toBeDefined()

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['kafka', 'clickhouse'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(findApplyButton().attributes('disabled')).toBeUndefined()
			expect(findResetButton().attributes('disabled')).toBeUndefined()

			await findApplyButton().trigger('click')
			expect(wrapper.emitted('apply')).toEqual([
				[
					{
						adm_status: 1,
						types: ['kafka', 'clickhouse'],
						labels: '{"env":"prod"}'
					}
				]
			])

			await findResetButton().trigger('click')
			expect(wrapper.emitted('reset')).toHaveLength(1)
		})

		it('should apply sidebar filters to sinksStore on Apply and reset only sidebar filters while preserving name', async () => {
			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			fetchSinksSpy.mockClear()

			const sidebar = wrapper.findComponent(SinkFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = sidebar.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await autocompletes[1].vm.$emit('update:modelValue', ['kafka', 'clickhouse'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			// Draft changes must not mutate store or refetch until Apply is clicked
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(fetchSinksSpy).not.toHaveBeenCalled()

			store.pagination.currentPage = 2
			store.filter.offset = 10
			store.filter.name = 'events'

			const applyBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			await applyBtn.trigger('click')
			await flushPromises()

			expect(store.filter.adm_status).toBe(0)
			expect(store.filter.types).toEqual(['kafka', 'clickhouse'])
			expect(store.filter.labels).toBe('{"env":"prod"}')
			expect(store.filter.name).toBe('events')
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchSinksSpy).toHaveBeenCalledTimes(1)

			fetchSinksSpy.mockClear()
			const resetBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!
			await resetBtn.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBe('events')
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchSinksSpy).toHaveBeenCalledTimes(1)
		})

		it('should not refetch on sidebar Reset for draft-only edits', async () => {
			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			fetchSinksSpy.mockClear()

			const sidebar = wrapper.findComponent(SinkFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await flushPromises()

			const sidebarResetBtn = sidebar
				.findAll('button')
				.find((btn) => btn.text().trim() === 'Reset')!
			await sidebarResetBtn.trigger('click')
			await flushPromises()

			expect(fetchSinksSpy).not.toHaveBeenCalled()
			expect(autocompletes[0].props('modelValue')).toBe('')
		})

		it('should ignore empty or invalid JSON labels in activeSidebarFilterCount and SinkFilterSidebar', async () => {
			const store = useSinksStore()
			const wrapper = mount(SinkTable, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))!

			for (const invalidLabels of ['{}', '  {}  ', '{invalid', '[]']) {
				store.filter.labels = invalidLabels
				await flushPromises()

				expect(findFilterBtn().attributes('variant')).toBe('outline')
				expect(findFilterBtn().text()).not.toContain('1')

				const sidebarWrapper = mount(SinkFilterSidebar, {
					props: {
						desktopOpen: true,
						mobileOpen: false,
						appliedFilters: {},
						activeCount: 0,
						types: []
					},
					global: { plugins: [pinia], stubs: globalStubs }
				})
				await flushPromises()

				const labelsFilter = sidebarWrapper.findComponent({ name: 'AppFilterLabels' })
				await labelsFilter.vm.$emit('update:modelValue', invalidLabels)
				await flushPromises()

				const applyBtn = sidebarWrapper
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Apply')!
				expect(applyBtn.attributes('disabled')).toBeDefined()
			}
		})

		it('should reset sinksStore filter and query state on unmount without extra fetch', async () => {
			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkIndex, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			store.filter.adm_status = 1
			store.filter.types = ['kafka' as any]
			store.filter.labels = '{"env":"prod"}'
			store.filter.name = 'events'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			const initialLimit = store.filter.limit

			fetchSinksSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(fetchSinksSpy).not.toHaveBeenCalled()
		})
	})
})
