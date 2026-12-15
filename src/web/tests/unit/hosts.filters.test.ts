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

import { useHostsStore } from '@/stores/hosts.store'
import AppFilterLabels from '@/components/app/AppFilterLabels.vue'
import HostFilterSidebar from '@/components/configuration/host/FilterSidebar.vue'
import HostTable from '@/components/configuration/host/Table.vue'
import HostIndex from '@/pages/configuration/host/index.vue'

describe('Hosts Filter', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Hosts Filter', () => {
		it('should render search input, Filters toggle button with active count, toolbar Reset button, and HostFilterSidebar inside HostTable', async () => {
			const store = useHostsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const searchInput = wrapper.find('input[placeholder="Search by name..."]')
			expect(searchInput.exists()).toBe(true)

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))
			const findToolbarResetBtn = () =>
				wrapper
					.find('[data-testid="host-filter-toolbar"]')
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Reset')

			expect(findFilterBtn()).toBeDefined()
			expect(findFilterBtn()!.attributes('variant')).toBe('outline')
			expect(findToolbarResetBtn()).toBeUndefined()

			store.filter.name = 'web-01'
			store.filter.monitored_by = 'node-1'
			store.filter.adm_status = 1
			await flushPromises()

			const sidebar = wrapper.findComponent(HostFilterSidebar)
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

			fetchHostsSpy.mockClear()
			await toolbarResetBtn!.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.monitored_by).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.template_ids).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(findToolbarResetBtn()).toBeUndefined()
			expect(fetchHostsSpy).toHaveBeenCalledTimes(1)
		})

		it('should render Node, Status, Labels, and Templates in HostFilterSidebar and defer applying until Apply is clicked', async () => {
			const wrapper = mount(HostFilterSidebar, {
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
					templates: [
						{
							template_id: 'tmpl-1',
							name: 'Linux',
							value: 'tmpl-1',
							label: 'Linux'
						} as any
					]
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(3)

			expect(autocompletes[0].props('placeholder')).toBe('All Nodes')
			expect(autocompletes[0].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('remote')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Status')
			expect(autocompletes[1].props('multiple')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			expect(autocompletes[2].props('placeholder')).toBe('All Templates')
			expect(autocompletes[2].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[2].props('showSelectedBadges')).toBe(true)
			expect(autocompletes[2].props('multiple')).toBe(true)
			expect(autocompletes[2].props('remote')).toBe(true)
			expect(autocompletes[2].props('clearable')).toBe(true)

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

			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await autocompletes[1].vm.$emit('update:modelValue', 1)
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await autocompletes[2].vm.$emit('update:modelValue', ['tmpl-1', 'tmpl-2'])
			await flushPromises()

			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(findApplyButton().attributes('disabled')).toBeUndefined()
			expect(findResetButton().attributes('disabled')).toBeUndefined()

			await autocompletes[2].vm.$emit('search', 'linux')
			expect(wrapper.emitted('search-templates')).toEqual([['linux', ['tmpl-1', 'tmpl-2']]])

			await findApplyButton().trigger('click')
			expect(wrapper.emitted('apply')).toEqual([
				[
					{
						monitored_by: 'node-1',
						adm_status: 1,
						labels: '{"env":"prod"}',
						template_ids: ['tmpl-1', 'tmpl-2']
					}
				]
			])

			await findResetButton().trigger('click')
			expect(wrapper.emitted('reset')).toHaveLength(1)
		})

		it('should apply sidebar filters to hostsStore on Apply and reset only sidebar filters while preserving name', async () => {
			const store = useHostsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const fetchFilterTemplatesSpy = vi.spyOn(store, 'fetchFilterTemplates')
			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			fetchHostsSpy.mockClear()

			const sidebar = wrapper.findComponent(HostFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = sidebar.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await autocompletes[1].vm.$emit('update:modelValue', 0)
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await autocompletes[2].vm.$emit('update:modelValue', ['tmpl-1'])
			await flushPromises()

			// Draft changes must not mutate store or refetch until Apply is clicked
			expect(store.filter.monitored_by).toBeUndefined()
			expect(fetchHostsSpy).not.toHaveBeenCalled()

			await autocompletes[2].vm.$emit('search', 'linux')
			await flushPromises()
			expect(fetchFilterTemplatesSpy).toHaveBeenCalledWith(undefined, 'linux', ['tmpl-1'])

			store.pagination.currentPage = 2
			store.filter.offset = 10
			store.filter.name = 'web-01'

			const applyBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			await applyBtn.trigger('click')
			await flushPromises()

			expect(store.filter.monitored_by).toBe('node-1')
			expect(store.filter.adm_status).toBe(0)
			expect(store.filter.labels).toBe('{"env":"prod"}')
			expect(store.filter.template_ids).toEqual(['tmpl-1'])
			expect(store.filter.name).toBe('web-01')
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchHostsSpy).toHaveBeenCalledTimes(1)

			fetchHostsSpy.mockClear()
			const resetBtn = sidebar.findAll('button').find((btn) => btn.text().trim() === 'Reset')!
			await resetBtn.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBe('web-01')
			expect(store.filter.monitored_by).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.template_ids).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchHostsSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset hostsStore filter and query state on unmount without extra fetch', async () => {
			const store = useHostsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const wrapper = mount(HostIndex, {
				global: {
					plugins: [pinia],
					stubs: {
						...globalStubs,
						HostTable: false
					}
				}
			})
			await flushPromises()

			store.filter.monitored_by = 'node-1'
			store.filter.adm_status = 1
			store.filter.labels = '{"env":"prod"}'
			store.filter.template_ids = ['tmpl-1']
			store.filter.name = 'web-01'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentHost = { host_id: 'host-1', name: 'Web 01' } as any
			const initialLimit = store.filter.limit

			fetchHostsSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.monitored_by).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.template_ids).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentHost).toBeNull()
			expect(fetchHostsSpy).not.toHaveBeenCalled()
		})

		it('should sync draft when appliedFilters prop changes externally and clear draft via resetDraft', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			await wrapper.setProps({
				appliedFilters: {
					monitored_by: 'node-2',
					adm_status: 1,
					labels: '{"tier":"api"}',
					template_ids: ['tmpl-2']
				},
				activeCount: 4
			})
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(autocompletes[0].props('modelValue')).toBe('node-2')
			expect(autocompletes[1].props('modelValue')).toBe(1)
			expect(labelsFilter.props('modelValue')).toBe('{"tier":"api"}')
			expect(autocompletes[2].props('modelValue')).toEqual(['tmpl-2'])
			;(wrapper.vm as { resetDraft: () => void }).resetDraft()
			await flushPromises()

			expect(autocompletes[0].props('modelValue')).toBe('')
			expect(autocompletes[1].props('modelValue')).toBe('')
			expect(labelsFilter.props('modelValue')).toBeUndefined()
			expect(autocompletes[2].props('modelValue')).toEqual([])
		})

		it('should preserve unsaved draft edits when appliedFilters re-emits a logically equal object', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {
						monitored_by: 'node-1',
						adm_status: 1,
						labels: '{"env":"prod","tier":"api"}',
						template_ids: ['tmpl-1', 'tmpl-2']
					},
					activeCount: 4,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			await autocompletes[0].vm.$emit('update:modelValue', 'node-draft')
			await flushPromises()

			await wrapper.setProps({
				appliedFilters: {
					monitored_by: ' node-1 ',
					adm_status: 1,
					labels: '{"tier":"api","env":"prod"}',
					template_ids: ['tmpl-2', 'tmpl-1']
				},
				activeCount: 4
			})
			await flushPromises()

			expect(autocompletes[0].props('modelValue')).toBe('node-draft')
			const applyBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Apply')
			expect(applyBtn?.attributes('disabled')).toBeUndefined()
		})

		it('should emit update:mobileOpen false on Apply when mobileOpen is true and emit update:desktopOpen false on desktop collapse', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: true,
					appliedFilters: {},
					activeCount: 0,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const collapseBtn = wrapper
				.findAll('button')
				.find((btn) => btn.text().trim() === 'Minimize')
			expect(collapseBtn).toBeDefined()
			await collapseBtn!.trigger('click')
			expect(wrapper.emitted('update:desktopOpen')).toEqual([[false]])

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await flushPromises()

			const applyBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			await applyBtn.trigger('click')
			expect(wrapper.emitted('update:mobileOpen')).toEqual([[false]])
		})

		it('should keep AppInputAutocomplete mounted when desktopOpen is toggled to false', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			expect(wrapper.findAllComponents({ name: 'AppInputAutocomplete' })).toHaveLength(3)

			await wrapper.setProps({ desktopOpen: false })
			await flushPromises()

			expect(wrapper.findAllComponents({ name: 'AppInputAutocomplete' })).toHaveLength(3)
			const card = wrapper.find('aside[aria-label="Filters"]')
			expect(card.exists()).toBe(true)
			expect((card.element as HTMLElement).style.display).toBe('none')
		})

		it('should not refetch on sidebar Reset for draft-only edits and should clear sidebar draft on toolbar Reset when only name is active', async () => {
			const store = useHostsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			fetchHostsSpy.mockClear()

			const sidebar = wrapper.findComponent(HostFilterSidebar)
			const autocompletes = sidebar.findAllComponents({ name: 'AppInputAutocomplete' })

			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await flushPromises()

			const sidebarResetBtn = sidebar
				.findAll('button')
				.find((btn) => btn.text().trim() === 'Reset')!
			await sidebarResetBtn.trigger('click')
			await flushPromises()

			expect(fetchHostsSpy).not.toHaveBeenCalled()
			expect(autocompletes[0].props('modelValue')).toBe('')

			store.filter.name = 'web-01'
			await autocompletes[0].vm.$emit('update:modelValue', 'node-2')
			await flushPromises()
			expect(autocompletes[0].props('modelValue')).toBe('node-2')

			const toolbarResetBtn = wrapper
				.find('[data-testid="host-filter-toolbar"]')
				.findAll('button')
				.find((btn) => btn.text().trim() === 'Reset')!
			await toolbarResetBtn.trigger('click')
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(autocompletes[0].props('modelValue')).toBe('')
			expect(fetchHostsSpy).toHaveBeenCalledTimes(1)
		})

		it('should pass empty selectedIds instead of stale applied template_ids when searching after clearing draft templates', async () => {
			const store = useHostsStore()
			const fetchFilterTemplatesSpy = vi.spyOn(store, 'fetchFilterTemplates')
			store.filter.template_ids = ['tmpl-1']

			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()
			fetchFilterTemplatesSpy.mockClear()

			const sidebar = wrapper.findComponent(HostFilterSidebar)
			const templateAutocomplete = sidebar.findAllComponents({
				name: 'AppInputAutocomplete'
			})[2]

			await templateAutocomplete.vm.$emit('update:modelValue', [])
			await templateAutocomplete.vm.$emit('search', 'linux')
			await flushPromises()

			expect(fetchFilterTemplatesSpy).toHaveBeenCalledWith(undefined, 'linux', [])
		})

		it('should keep Apply button disabled when template_ids are only reordered in draft', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {
						template_ids: ['tmpl-1', 'tmpl-2']
					},
					activeCount: 1,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const applyBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			expect(applyBtn.attributes('disabled')).toBeDefined()

			const templateAutocomplete = wrapper.findAllComponents({
				name: 'AppInputAutocomplete'
			})[2]
			await templateAutocomplete.vm.$emit('update:modelValue', ['tmpl-2', 'tmpl-1'])
			await flushPromises()

			expect(applyBtn.attributes('disabled')).toBeDefined()
		})

		it('should keep Apply disabled when labels differ only in key order and preserve insertion order when value changes', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {
						labels: '{"env":"prod","tier":"api"}'
					},
					activeCount: 1,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const applyBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			expect(applyBtn().attributes('disabled')).toBeDefined()

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			await labelsFilter.vm.$emit('update:modelValue', '{"tier":"api","env":"prod"}')
			await flushPromises()

			expect(applyBtn().attributes('disabled')).toBeDefined()

			await labelsFilter.vm.$emit('update:modelValue', '{"tier":"worker","env":"prod"}')
			await flushPromises()

			expect(applyBtn().attributes('disabled')).toBeUndefined()
			await applyBtn().trigger('click')
			await flushPromises()

			expect(wrapper.emitted('apply')?.[0]).toEqual([
				{
					monitored_by: undefined,
					adm_status: undefined,
					labels: '{"tier":"worker","env":"prod"}',
					template_ids: undefined
				}
			])
		})

		it('should ignore invalid adm_status values in activeSidebarFilterCount', async () => {
			const store = useHostsStore()
			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))!

			store.filter.adm_status = 2 as any
			await flushPromises()
			expect(findFilterBtn().attributes('variant')).toBe('outline')
			expect(findFilterBtn().text().trim()).toBe('Filters')

			store.filter.adm_status = 0
			await flushPromises()
			expect(findFilterBtn().attributes('variant')).toBe('default')
			expect(findFilterBtn().text()).toContain('1')
		})

		it('should ignore empty or invalid JSON labels in activeSidebarFilterCount and HostFilterSidebar', async () => {
			const store = useHostsStore()
			const wrapper = mount(HostTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const findFilterBtn = () =>
				wrapper.findAll('button').find((btn) => btn.text().includes('Filters'))!

			store.filter.labels = '{}'
			await flushPromises()
			expect(findFilterBtn().attributes('variant')).toBe('outline')
			expect(findFilterBtn().text().trim()).toBe('Filters')

			store.filter.labels = 'not-json'
			await flushPromises()
			expect(findFilterBtn().attributes('variant')).toBe('outline')
			expect(findFilterBtn().text().trim()).toBe('Filters')

			store.filter.labels = '{"env":"prod"}'
			await flushPromises()
			expect(findFilterBtn().attributes('variant')).toBe('default')
			expect(findFilterBtn().text()).toContain('1')

			for (const invalidLabels of ['{}', 'not-json']) {
				const sidebarWrapper = mount(HostFilterSidebar, {
					props: {
						desktopOpen: true,
						mobileOpen: false,
						appliedFilters: { labels: invalidLabels },
						activeCount: 0,
						nodes: [],
						templates: []
					},
					global: { plugins: [pinia], stubs: globalStubs }
				})
				await flushPromises()

				const resetBtn = sidebarWrapper
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Reset')!
				const applyBtn = sidebarWrapper
					.findAll('button')
					.find((btn) => btn.text().trim() === 'Apply')!

				expect(resetBtn.attributes('disabled')).toBeDefined()
				expect(applyBtn.attributes('disabled')).toBeDefined()
			}
		})

		it('should associate the Labels field label with AppFilterLabels trigger id', async () => {
			const sidebarWrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {},
					activeCount: 0,
					nodes: [],
					templates: []
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const labelsLabel = sidebarWrapper
				.findAll('label')
				.find((el) => el.text().trim() === 'Labels')
			expect(labelsLabel).toBeDefined()
			const forId = labelsLabel!.attributes('for')
			expect(forId).toBeTruthy()

			const labelsComponent = sidebarWrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsComponent.props('id')).toBe(forId)
			expect(labelsComponent.find(`button[id="${forId}"]`).exists()).toBe(true)

			const directWrapper = mount(AppFilterLabels, {
				props: {
					id: 'custom-labels-trigger'
				},
				global: {
					stubs: {
						...globalStubs,
						UiPopover: { template: '<div><slot /></div>' },
						UiPopoverTrigger: { template: '<div><slot /></div>' },
						UiPopoverContent: { template: '<div><slot /></div>' }
					}
				}
			})
			await flushPromises()

			expect(directWrapper.find('button[id="custom-labels-trigger"]').exists()).toBe(true)
		})

		it('should render removable badges underneath Labels and Templates and preserve cached template names across remote searches', async () => {
			const wrapper = mount(HostFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false,
					appliedFilters: {
						labels: '{"env":"prod","tier":"api"}',
						template_ids: ['tmpl-1', 'tmpl-2']
					},
					activeCount: 2,
					nodes: [],
					templates: [
						{
							template_id: 'tmpl-1',
							name: 'Linux',
							value: 'tmpl-1',
							label: 'Linux'
						} as any,
						{
							template_id: 'tmpl-2',
							name: 'Nginx',
							value: 'tmpl-2',
							label: 'Nginx'
						} as any
					]
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const labelsBadges = wrapper.find('[data-testid="labels-selected-badges"]')
			expect(labelsBadges.exists()).toBe(true)
			expect(labelsBadges.text()).toContain('env: prod')
			expect(labelsBadges.text()).toContain('tier: api')

			const templatesBadges = wrapper.find('[data-testid="autocomplete-selected-badges"]')
			expect(templatesBadges.exists()).toBe(true)
			expect(templatesBadges.text()).toContain('Linux')
			expect(templatesBadges.text()).toContain('Nginx')

			await wrapper.setProps({
				templates: [
					{
						template_id: 'tmpl-3',
						name: 'Postgres',
						value: 'tmpl-3',
						label: 'Postgres'
					} as any
				]
			})
			await flushPromises()

			expect(wrapper.find('[data-testid="autocomplete-selected-badges"]').text()).toContain(
				'Linux'
			)
			expect(wrapper.find('[data-testid="autocomplete-selected-badges"]').text()).toContain(
				'Nginx'
			)

			await wrapper.find('button[aria-label="Remove label env"]').trigger('click')
			await flushPromises()
			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(wrapper.find('[data-testid="labels-selected-badges"]').text()).not.toContain(
				'env: prod'
			)
			expect(wrapper.find('[data-testid="labels-selected-badges"]').text()).toContain(
				'tier: api'
			)

			await wrapper.find('button[aria-label="Remove label tier"]').trigger('click')
			await flushPromises()
			expect(wrapper.find('[data-testid="labels-selected-badges"]').exists()).toBe(false)

			await wrapper.find('button[aria-label="Remove Linux"]').trigger('click')
			await flushPromises()
			expect(wrapper.emitted('apply')).toBeUndefined()
			expect(
				wrapper.find('[data-testid="autocomplete-selected-badges"]').text()
			).not.toContain('Linux')
			expect(wrapper.find('[data-testid="autocomplete-selected-badges"]').text()).toContain(
				'Nginx'
			)

			const applyBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === 'Apply')!
			await applyBtn.trigger('click')
			expect(wrapper.emitted('apply')).toEqual([
				[
					{
						monitored_by: undefined,
						adm_status: undefined,
						labels: undefined,
						template_ids: ['tmpl-2']
					}
				]
			])
		})

		it('should preserve cached remote autocomplete labels across mobile sheet close and reopen', async () => {
			const originalMatchMedia = window.matchMedia
			const mediaQueryList = {
				matches: false,
				media: '(min-width: 1024px)',
				onchange: null,
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
				addListener: vi.fn(),
				removeListener: vi.fn(),
				dispatchEvent: vi.fn()
			} as unknown as MediaQueryList
			window.matchMedia = vi.fn().mockImplementation(() => mediaQueryList)

			try {
				const sheetStub = {
					name: 'Sheet',
					props: ['open'],
					template: '<div v-if="open" data-testid="sheet-stub"><slot /></div>'
				}
				const sheetContentStub = {
					name: 'SheetContent',
					template: '<div><slot /></div>'
				}
				const sheetSlotStub = {
					template: '<div><slot /></div>'
				}

				const wrapper = mount(HostFilterSidebar, {
					props: {
						desktopOpen: true,
						mobileOpen: true,
						appliedFilters: {
							template_ids: ['tmpl-1']
						},
						activeCount: 1,
						nodes: [],
						templates: [
							{
								template_id: 'tmpl-1',
								name: 'Linux',
								value: 'tmpl-1',
								label: 'Linux'
							} as any
						]
					},
					global: {
						stubs: {
							...globalStubs,
							Sheet: sheetStub,
							UiSheet: sheetStub,
							SheetContent: sheetContentStub,
							UiSheetContent: sheetContentStub,
							SheetHeader: sheetSlotStub,
							UiSheetHeader: sheetSlotStub,
							SheetTitle: sheetSlotStub,
							UiSheetTitle: sheetSlotStub,
							SheetFooter: sheetSlotStub,
							UiSheetFooter: sheetSlotStub
						}
					}
				})
				await flushPromises()

				expect(
					wrapper.find('[data-testid="autocomplete-selected-badges"]').text()
				).toContain('Linux')

				// Close mobile sheet (unmounts slot content) and replace remote options
				await wrapper.setProps({
					mobileOpen: false,
					templates: [
						{
							template_id: 'tmpl-2',
							name: 'Postgres',
							value: 'tmpl-2',
							label: 'Postgres'
						} as any
					]
				})
				await flushPromises()

				// Reopen mobile sheet: cached label for 'tmpl-1' must still be shown
				await wrapper.setProps({ mobileOpen: true })
				await flushPromises()

				expect(
					wrapper.find('[data-testid="autocomplete-selected-badges"]').text()
				).toContain('Linux')
			} finally {
				window.matchMedia = originalMatchMedia
			}
		})
	})
})
