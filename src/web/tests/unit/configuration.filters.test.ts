// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import '@/prototypes/string.prototype'
import appHelper from '@/app/helpers/app.helper'
import endpointsApi from '@/app/api/endpoints.api'
import hostsApi from '@/app/api/hosts.api'
import itemsApi from '@/app/api/items.api'
import listenersApi from '@/app/api/listeners.api'
import nodesApi from '@/app/api/nodes.api'
import sinksApi from '@/app/api/sinks.api'
import templatesApi from '@/app/api/templates.api'
import {
	ITEM_HEALTH_FILTER_OPTIONS,
	ITEM_HEALTH_FILTER_STATES
} from '@@/shared/constants/items.constant'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { useHostsStore } from '@/stores/hosts.store'
import { useListenerStore } from '@/stores/listeners.store'
import { useItemsStore } from '@/stores/items.store'
import { useSinksStore } from '@/stores/sinks.store'
import { usePipelineStore } from '@/stores/pipelines.store'
import { useTemplateItemsStore } from '@/stores/template-items.store'
import { useTemplatesStore } from '@/stores/templates.store'
import { useUsersStore } from '@/stores/users.store'

vi.stubGlobal('definePageMeta', vi.fn())

const mockRoute = reactive({
	query: {} as Record<string, any>,
	params: {} as Record<string, any>,
	path: '/configuration/item'
})

const mockReplace = vi.fn(async ({ query }: { query: Record<string, any> }) => {
	mockRoute.query = { ...query }
})

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		push: vi.fn(),
		replace: mockReplace
	})
}))

import AppTable from '@/components/app/AppTable.vue'
import EndpointForm from '@/components/configuration/endpoint/Form.vue'
import EndpointTable from '@/components/configuration/endpoint/Table.vue'
import HostTable from '@/components/configuration/host/Table.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import ListenerTable from '@/components/configuration/listener/Table.vue'
import SinkTable from '@/components/configuration/sinks/Table.vue'
import TemplateTable from '@/components/configuration/templates/Table.vue'
import TemplateItemsTable from '@/components/configuration/template-items/Table.vue'
import PipelineTable from '@/components/pipeline/Table.vue'
import UserToolbar from '@/components/users/UserToolbar.vue'
import EndpointIndex from '@/pages/configuration/endpoint/index.vue'
import HostIndex from '@/pages/configuration/host/index.vue'
import ListenerIndex from '@/pages/configuration/listener/index.vue'
import ItemIndex from '@/pages/configuration/item/index.vue'
import SinkIndex from '@/pages/configuration/sink/index.vue'
import PipelineIndex from '@/pages/pipeline/index.vue'
import TemplateIndex from '@/pages/configuration/template/index.vue'
import TemplateItemsIndex from '@/pages/configuration/template/[template_id]/items.vue'
import UserManagementIndex from '@/pages/user-management/index.vue'

vi.mock('@/app/services/http.service', () => ({
	httpService: {
		get: vi.fn().mockResolvedValue({
			status_code: 200,
			success: true,
			data: {
				endpoints: [],
				listeners: [],
				items: [],
				processors: [],
				sinks: [],
				hosts: [],
				nodes: [],
				templates: [],
				total: 0
			}
		}),
		post: vi.fn(),
		put: vi.fn(),
		delete: vi.fn()
	}
}))

vi.mock('@/app/api/hosts.api', () => ({
	default: {
		getHosts: vi.fn().mockResolvedValue({
			status_code: 200,
			success: true,
			data: {
				hosts: [
					{ host_id: 'host-1', name: 'Host Alpha' },
					{ host_id: 'host-2', name: 'Host Beta' }
				]
			}
		})
	}
}))

const globalStubs = {
	AppLayoutPageContainer: { template: '<div><slot /></div>' },
	AppLayoutPageHeader: { template: '<div><slot /><slot name="actions" /></div>' },
	UiButton: { template: '<button><slot /></button>' },
	UiBadge: { template: '<span><slot /></span>' },
	UiIcon: { template: '<span class="icon-stub" />' },
	UiInput: { template: '<input />' },
	UiDropdownMenu: { template: '<div class="dropdown"><slot /></div>' },
	UiDropdownMenuTrigger: { template: '<div><slot /></div>' },
	UiDropdownMenuContent: { template: '<div class="dropdown-content"><slot /></div>' },
	UiDropdownMenuItem: { template: '<div><slot /></div>' },
	UiDropdownMenuSeparator: { template: '<hr />' },
	AppTable: { template: '<div class="app-table-stub" />' },
	AppInputCluster: { template: '<div class="cluster-input-stub" />' },
	AppInputHost: { template: '<div class="host-input-stub" />' },
	DynamicZodForm: { template: '<div><slot name="field:host_id" /></div>' },
	ModalDetail: { template: '<div class="modal-detail-stub" />' },
	ModalEndpointForm: { template: '<div class="modal-endpoint-form-stub" />' },
	ModalHostForm: { template: '<div class="modal-host-form-stub" />' },
	ModalItemsForm: { template: '<div class="modal-items-form-stub" />' },
	ModalItemsTemplateForm: { template: '<div class="modal-items-template-form-stub" />' },
	ModalListenerForm: { template: '<div class="modal-listener-form-stub" />' },
	ModalSinkForm: { template: '<div class="modal-sink-form-stub" />' },
	ModalTemplateForm: { template: '<div class="modal-template-form-stub" />' },
	ModalForm: { template: '<div class="modal-form-stub" />' },
	ToggleTemplate: { template: '<div class="toggle-template-stub" />' },
	'endpoint-table': { template: '<div class="endpoint-table-stub" />' },
	'host-table': { template: '<div class="host-table-stub" />' },
	'listener-table': { template: '<div class="listener-table-stub" />' },
	'items-table': { template: '<div class="items-table-stub" />' },
	'sink-table': { template: '<div class="sink-table-stub" />' },
	'template-table': { template: '<div class="template-table-stub" />' },
	'template-items-table': { template: '<div class="template-items-table-stub" />' },
	'pipeline-table': { template: '<div class="pipeline-table-stub" />' },
	'modal-form': { template: '<div class="modal-form-stub" />' },
	UserStatsCards: { template: '<div class="user-stats-stub" />' },
	UserToolbar: { template: '<div class="user-toolbar-stub" />' },
	UserTable: { template: '<div class="user-table-stub" />' },
	ModalUserDetail: { template: '<div class="modal-user-detail-stub" />' },
	ModalUserForm: { template: '<div class="modal-user-form-stub" />' },
	ModalDeleteUser: { template: '<div class="modal-delete-user-stub" />' },
	'config-drawer': { template: '<div class="drawer-stub" />' },
	stats: { template: '<div class="stats-stub" />' },
	teleport: true
}

describe('Configuration Filters', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		mockRoute.query = {}
		mockRoute.params = {}
		mockRoute.path = '/configuration/item'
		vi.restoreAllMocks()
		vi.clearAllMocks()
	})

	describe('Hosts Filter', () => {
		it('should render inline filters for Node, Status, Labels, and Templates', async () => {
			const wrapper = mount(HostTable, { global: { stubs: globalStubs } })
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
			expect(autocompletes[2].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[2].props('multiple')).toBe(true)
			expect(autocompletes[2].props('remote')).toBe(true)
			expect(autocompletes[2].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
		})

		it('should update hostsStore filters, trigger remote template search, and reset all filters together', async () => {
			const store = useHostsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const fetchFilterTemplatesSpy = vi.spyOn(store, 'fetchFilterTemplates')
			const wrapper = mount(HostTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			fetchHostsSpy.mockClear()
			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await flushPromises()
			expect(findResetButton()).toBeDefined()
			expect(store.filter.monitored_by).toBe('node-1')
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchHostsSpy).toHaveBeenCalledTimes(1)

			await autocompletes[0].vm.$emit('update:modelValue', '')
			await flushPromises()
			expect(findResetButton()).toBeUndefined()
			expect(store.filter.monitored_by).toBeUndefined()
			expect(fetchHostsSpy).toHaveBeenCalledTimes(2)

			await autocompletes[1].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[1].vm.$emit('update:modelValue', 1)
			await flushPromises()
			expect(store.filter.adm_status).toBe(1)

			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()
			expect(store.filter.labels).toBe('{"env":"prod"}')

			await autocompletes[2].vm.$emit('update:modelValue', ['tmpl-1', 'tmpl-2'])
			await flushPromises()
			expect(store.filter.template_ids).toEqual(['tmpl-1', 'tmpl-2'])

			await autocompletes[2].vm.$emit('search', 'linux')
			await flushPromises()
			expect(fetchFilterTemplatesSpy).toHaveBeenCalledWith(undefined, 'linux', [
				'tmpl-1',
				'tmpl-2'
			])

			await autocompletes[0].vm.$emit('update:modelValue', 'node-2')
			store.filter.name = 'web-01'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchHostsSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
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
			const wrapper = mount(HostIndex, { global: { stubs: globalStubs } })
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
	})

	describe('Endpoints Filter', () => {
		it('should render inline AppInputAutocomplete for Status, Type, and Host beside search in EndpointTable', async () => {
			const pageWrapper = mount(EndpointIndex, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const wrapper = mount(EndpointTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(3)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			expect(autocompletes[2].props('placeholder')).toBe('All Hosts')
			expect(autocompletes[2].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[2].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[2].props('multiple')).toBe(true)
			expect(autocompletes[2].props('remote')).toBe(true)
			expect(autocompletes[2].props('clearable')).toBe(true)
		})

		it('should update endpointsStore.filter, trigger remote host search, and reset Name, Status, Type, and Host together', async () => {
			const store = useEndpointsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const wrapper = mount(EndpointTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['snmp_v2c', 'http'])
			await autocompletes[2].vm.$emit('update:modelValue', ['host-1', 'host-2'])
			await flushPromises()

			expect(findResetButton()).toBeDefined()
			expect(store.filter.adm_status).toBe(1)
			expect(store.filter.types).toEqual(['snmp_v2c', 'http'])
			expect(store.filter.host_ids).toEqual(['host-1', 'host-2'])

			await autocompletes[2].vm.$emit('search', 'alpha')
			await flushPromises()
			expect(fetchHostsSpy).toHaveBeenCalledWith(undefined, 'alpha', ['host-1', 'host-2'])

			store.filter.name = 'router'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchEndpointsSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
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
			const wrapper = mount(EndpointIndex, { global: { stubs: globalStubs } })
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

	describe('Listeners Filter', () => {
		it('should render inline filters for Status, Type, and Labels beside search in ListenerTable', async () => {
			const pageWrapper = mount(ListenerIndex, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const wrapper = mount(ListenerTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(2)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
		})

		it('should update listenersStore.filter and reset Name, Status, Type, and Labels together', async () => {
			const store = useListenerStore()
			const fetchListenersSpy = vi.spyOn(store, 'fetchListeners')
			const wrapper = mount(ListenerTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['snmp_trap', 'syslog'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(findResetButton()).toBeDefined()
			expect(store.filter.adm_status).toBe(1)
			expect(store.filter.types).toEqual(['snmp_trap', 'syslog'])
			expect(store.filter.labels).toBe('{"env":"prod"}')

			store.filter.name = 'trap'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchListenersSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchListenersSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset listenersStore filter and query state on unmount without extra fetch', async () => {
			const store = useListenerStore()
			const fetchListenersSpy = vi.spyOn(store, 'fetchListeners')
			const wrapper = mount(ListenerIndex, { global: { stubs: globalStubs } })
			await flushPromises()

			store.filter.adm_status = 1
			store.filter.types = ['snmp_trap' as any]
			store.filter.labels = '{"env":"prod"}'
			store.filter.name = 'trap'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			const initialLimit = store.filter.limit

			fetchListenersSpy.mockClear()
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
			expect(fetchListenersSpy).not.toHaveBeenCalled()
		})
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

		it('should render inline filters for Status, Health, Node, Type, Host, Endpoint, Listener, Template, and Labels beside search in ItemsTable', async () => {
			const pageWrapper = mount(ItemIndex, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(8)

			expect(autocompletes[0].props('placeholder')).toBe('All Nodes')
			expect(autocompletes[0].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Status')
			expect(autocompletes[1].props('multiple')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			expect(autocompletes[2].props('placeholder')).toBe('All Health')
			expect(autocompletes[2].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[2].props('multiple')).toBe(true)
			expect(autocompletes[2].props('remote')).toBe(false)
			expect(autocompletes[2].props('clearable')).toBe(true)
			expect(autocompletes[2].props('options')).toEqual(ITEM_HEALTH_FILTER_OPTIONS)
			expect(
				(autocompletes[2].props('options') as Array<{ value: string }>).map((o) => o.value)
			).toEqual([...ITEM_HEALTH_FILTER_STATES])
			expect(
				(autocompletes[2].props('options') as Array<{ value: string }>).some(
					(o) => o.value === 'unknown'
				)
			).toBe(false)

			expect(autocompletes[3].props('placeholder')).toBe('All Types')
			expect(autocompletes[3].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[3].props('multiple')).toBe(true)
			expect(autocompletes[3].props('remote')).toBe(false)
			expect(autocompletes[3].props('clearable')).toBe(true)

			expect(autocompletes[4].props('placeholder')).toBe('All Hosts')
			expect(autocompletes[4].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[4].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[4].props('multiple')).toBe(true)
			expect(autocompletes[4].props('remote')).toBe(true)
			expect(autocompletes[4].props('clearable')).toBe(true)

			expect(autocompletes[5].props('placeholder')).toBe('All Endpoints')
			expect(autocompletes[5].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[5].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[5].props('multiple')).toBe(true)
			expect(autocompletes[5].props('remote')).toBe(true)
			expect(autocompletes[5].props('clearable')).toBe(true)

			expect(autocompletes[6].props('placeholder')).toBe('All Listeners')
			expect(autocompletes[6].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[6].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[6].props('multiple')).toBe(true)
			expect(autocompletes[6].props('remote')).toBe(true)
			expect(autocompletes[6].props('clearable')).toBe(true)

			expect(autocompletes[7].props('placeholder')).toBe('All Templates')
			expect(autocompletes[7].props('subLabelKey')).toBe('cluster_name')
			expect(autocompletes[7].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[7].props('multiple')).toBe(true)
			expect(autocompletes[7].props('remote')).toBe(true)
			expect(autocompletes[7].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')

			pageWrapper.unmount()
			wrapper.unmount()
		})

		it('should update itemsStore.filter, trigger remote search, and reset Name and all filters together', async () => {
			const store = useItemsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const fetchListenersSpy = vi.spyOn(store, 'fetchListeners')
			const fetchFilterTemplatesSpy = vi.spyOn(store, 'fetchFilterTemplates')
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[1].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[0].vm.$emit('update:modelValue', 'node-1')
			await autocompletes[1].vm.$emit('update:modelValue', 1)
			await autocompletes[3].vm.$emit('update:modelValue', ['snmp', 'http'])
			await autocompletes[5].vm.$emit('update:modelValue', ['ep-123', 'ep-456'])
			await autocompletes[6].vm.$emit('update:modelValue', ['ls-111', 'ls-222'])
			await autocompletes[7].vm.$emit('update:modelValue', ['tmpl-1', 'tmpl-2'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(findResetButton()).toBeDefined()
			expect(store.filter.adm_status).toBe(1)
			expect(store.filter.monitored_by).toBe('node-1')
			expect(store.filter.types).toEqual(['snmp', 'http'])
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.endpoint_ids).toEqual(['ep-123', 'ep-456'])
			expect(store.filter.listener_ids).toEqual(['ls-111', 'ls-222'])
			expect(store.filter.template_ids).toEqual(['tmpl-1', 'tmpl-2'])
			expect(store.filter.labels).toBe('{"env":"prod"}')

			await autocompletes[4].vm.$emit('search', 'alpha')
			await autocompletes[5].vm.$emit('search', 'router')
			await autocompletes[6].vm.$emit('search', 'trap')
			await autocompletes[7].vm.$emit('search', 'linux')
			await flushPromises()
			expect(fetchHostsSpy).toHaveBeenCalledWith(undefined, 'alpha', undefined)
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(undefined, 'router', undefined, [
				'ep-123',
				'ep-456'
			])
			expect(fetchListenersSpy).toHaveBeenCalledWith(undefined, 'trap', ['ls-111', 'ls-222'])
			expect(fetchFilterTemplatesSpy).toHaveBeenCalledWith(undefined, 'linux', [
				'tmpl-1',
				'tmpl-2'
			])

			store.filter.name = 'cpu'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchItemsSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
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
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)

			wrapper.unmount()
		})

		it('should switch to getItemsByState, disable incompatible filters and Name sort, and allow supported combined filters', async () => {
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

			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const nodeFilter = findAutocompleteByPlaceholder(wrapper, 'All Nodes')
			const statusFilter = findAutocompleteByPlaceholder(wrapper, 'All Status')
			const healthFilter = findAutocompleteByPlaceholder(wrapper, 'All Health')
			const typesFilter = findAutocompleteByPlaceholder(wrapper, 'All Types')
			const hostsFilter = findAutocompleteByPlaceholder(wrapper, 'All Hosts')
			const endpointsFilter = findAutocompleteByPlaceholder(wrapper, 'All Endpoints')
			const listenersFilter = findAutocompleteByPlaceholder(wrapper, 'All Listeners')
			const templatesFilter = findAutocompleteByPlaceholder(wrapper, 'All Templates')
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			const appTable = wrapper.findComponent(AppTable)

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			// Enable sorting first to verify activating Health clears it
			getItemsSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'name', order: 'asc' })
			await flushPromises()
			expect(store.filter.order_by).toBe('name')
			expect(store.filter.order_dir).toBe('asc')
			expect(getItemsSpy).toHaveBeenCalledTimes(1)

			// Activate Health filter alongside supported filters
			getItemsSpy.mockClear()
			getItemsByStateSpy.mockClear()
			store.filter.name = 'cpu'
			await nodeFilter.vm.$emit('update:modelValue', 'node-1')
			await typesFilter.vm.$emit('update:modelValue', ['snmp'])
			await hostsFilter.vm.$emit('update:modelValue', ['host-1'])
			await endpointsFilter.vm.$emit('update:modelValue', ['ep-1'])
			await listenersFilter.vm.$emit('update:modelValue', ['ls-1'])
			await flushPromises()

			getItemsSpy.mockClear()
			getItemsByStateSpy.mockClear()
			await healthFilter.vm.$emit('update:modelValue', ['failing', 'stale'])
			await flushPromises()

			expect(findResetButton()).toBeDefined()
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

			// Incompatible filters and Name column sorting become disabled
			expect(statusFilter.props('disabled')).toBe(true)
			expect(templatesFilter.props('disabled')).toBe(true)
			expect(labelsFilter.props('disabled')).toBe(true)
			expect(healthFilter.props('disabled')).toBe(false)

			const columns = appTable.vm.$attrs.columns as Array<{ key: string; sortable?: boolean }>
			expect(columns.find((c) => c.key === 'name')?.sortable).toBe(false)

			// Sort events are ignored while Health filter is active
			getItemsByStateSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'name', order: 'desc' })
			await flushPromises()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(getItemsByStateSpy).not.toHaveBeenCalled()

			// Clearing Health filter re-enables incompatible filters & Name sort and switches back to getItems
			getItemsSpy.mockClear()
			getItemsByStateSpy.mockClear()
			await healthFilter.vm.$emit('update:modelValue', [])
			await flushPromises()

			expect(store.filter.states).toBeUndefined()
			expect(statusFilter.props('disabled')).toBe(false)
			expect(templatesFilter.props('disabled')).toBe(false)
			expect(labelsFilter.props('disabled')).toBe(false)
			const restoredColumns = appTable.vm.$attrs.columns as Array<{
				key: string
				sortable?: boolean
			}>
			expect(restoredColumns.find((c) => c.key === 'name')?.sortable).toBe(true)
			expect(getItemsByStateSpy).not.toHaveBeenCalled()
			expect(getItemsSpy).toHaveBeenCalledTimes(1)

			// Reset button clears Health filter when active
			await healthFilter.vm.$emit('update:modelValue', ['ok'])
			await flushPromises()
			expect(store.filter.states).toEqual(['ok'])
			await findResetButton()!.trigger('click')
			await flushPromises()
			expect(store.filter.states).toBeUndefined()

			wrapper.unmount()
		})

		it('should disable Health filter when Status, Templates, or Labels is active and continue using getItems', async () => {
			const getItemsSpy = vi.spyOn(itemsApi, 'getItems').mockResolvedValue({
				status_code: 200,
				success: true,
				data: { items: [], total: 0 }
			})
			const getItemsByStateSpy = vi.spyOn(itemsApi, 'getItemsByState')

			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const statusFilter = findAutocompleteByPlaceholder(wrapper, 'All Status')
			const healthFilter = findAutocompleteByPlaceholder(wrapper, 'All Health')
			const templatesFilter = findAutocompleteByPlaceholder(wrapper, 'All Templates')
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			expect(healthFilter.props('disabled')).toBe(false)

			// Status disables Health
			await statusFilter.vm.$emit('update:modelValue', 1)
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(true)
			await statusFilter.vm.$emit('update:modelValue', '')
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(false)

			// Templates disables Health
			await templatesFilter.vm.$emit('update:modelValue', ['tmpl-1'])
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(true)
			await templatesFilter.vm.$emit('update:modelValue', [])
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(false)

			// Labels disables Health
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(true)
			await labelsFilter.vm.$emit('update:modelValue', undefined)
			await flushPromises()
			expect(healthFilter.props('disabled')).toBe(false)

			expect(getItemsSpy).toHaveBeenCalled()
			expect(getItemsByStateSpy).not.toHaveBeenCalled()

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

			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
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

		it('should chain host filter with endpoint options, remote search, and prune mismatched endpoints', async () => {
			const store = useItemsStore()
			const fetchEndpointsSpy = vi.spyOn(store, 'fetchEndpoints')
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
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

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			await autocompletes[5].vm.$emit('update:modelValue', ['ep-a1', 'ep-b1'])
			await flushPromises()

			fetchEndpointsSpy.mockClear()
			fetchItemsSpy.mockClear()

			// Selecting host-1 should prune ep-b1, keep ep-a1, refetch endpoints for host-1, and fetch items once
			await autocompletes[4].vm.$emit('update:modelValue', ['host-1'])
			await flushPromises()

			expect(store.filter.host_ids).toEqual(['host-1'])
			expect(store.filter.endpoint_ids).toEqual(['ep-a1'])
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				undefined,
				['host-1'],
				['ep-a1']
			)
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)

			// Searching endpoints while host-1 is active forwards host_ids and selected endpoint_ids
			fetchEndpointsSpy.mockClear()
			await autocompletes[5].vm.$emit('search', 'alpha')
			await flushPromises()
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(
				undefined,
				'alpha',
				['host-1'],
				['ep-a1']
			)

			// Clearing host selection keeps currently selected endpoints and refetches unfiltered endpoints
			fetchEndpointsSpy.mockClear()
			await autocompletes[4].vm.$emit('update:modelValue', [])
			await flushPromises()
			expect(store.filter.host_ids).toBeUndefined()
			expect(store.filter.endpoint_ids).toEqual(['ep-a1'])
			expect(fetchEndpointsSpy).toHaveBeenCalledWith(undefined, undefined, undefined, [
				'ep-a1'
			])

			wrapper.unmount()
		})

		it('should reset itemsStore filter and query state on unmount without extra fetch', async () => {
			const store = useItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(ItemIndex, { global: { stubs: globalStubs } })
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
	})

	describe('Sinks Filter', () => {
		it('should render inline filters for Status, Type, and Labels beside search in SinkTable', async () => {
			const pageWrapper = mount(SinkIndex, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const wrapper = mount(SinkTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(2)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
		})

		it('should update sinksStore.filter and reset Name, Status, Type, and Labels together', async () => {
			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['kafka', 'clickhouse'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(findResetButton()).toBeDefined()
			expect(store.filter.adm_status).toBe(1)
			expect(store.filter.types).toEqual(['kafka', 'clickhouse'])
			expect(store.filter.labels).toBe('{"env":"prod"}')

			store.filter.name = 'events'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchSinksSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchSinksSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset sinksStore filter and query state on unmount without extra fetch', async () => {
			const store = useSinksStore()
			const fetchSinksSpy = vi.spyOn(store, 'fetchSinks')
			const wrapper = mount(SinkIndex, { global: { stubs: globalStubs } })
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

	describe('Templates Cleanup', () => {
		it('should show Reset button in TemplateTable when search is active and reset Name in one fetch', async () => {
			const store = useTemplatesStore()
			const fetchTemplatesSpy = vi.spyOn(store, 'fetchTemplates')
			const wrapper = mount(TemplateTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.name = 'linux'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchTemplatesSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchTemplatesSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset templatesStore filter and currentTemplate on unmount without extra fetch', async () => {
			const store = useTemplatesStore()
			const fetchTemplatesSpy = vi.spyOn(store, 'fetchTemplates')
			const wrapper = mount(TemplateIndex, { global: { stubs: globalStubs } })
			await flushPromises()

			store.filter.name = 'linux'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentTemplate = { template_id: 'tmpl-1', name: 'Linux' } as any
			const initialLimit = store.filter.limit

			fetchTemplatesSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentTemplate).toBeNull()
			expect(fetchTemplatesSpy).not.toHaveBeenCalled()
		})
	})

	describe('Template Items Filter', () => {
		it('should render inline filters for Status, Type, and Labels beside search in TemplateItemsTable', async () => {
			const pageWrapper = mount(TemplateItemsIndex, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(pageWrapper.findComponent({ name: 'AppFilterDropdown' }).exists()).toBe(false)

			const wrapper = mount(TemplateItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			expect(autocompletes.length).toBe(2)

			expect(autocompletes[0].props('placeholder')).toBe('All Status')
			expect(autocompletes[0].props('multiple')).toBe(false)
			expect(autocompletes[0].props('clearable')).toBe(true)

			expect(autocompletes[1].props('placeholder')).toBe('All Types')
			expect(autocompletes[1].props('maxVisibleTags')).toBe(1)
			expect(autocompletes[1].props('multiple')).toBe(true)
			expect(autocompletes[1].props('remote')).toBe(false)
			expect(autocompletes[1].props('clearable')).toBe(true)

			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })
			expect(labelsFilter.exists()).toBe(true)
			expect(labelsFilter.props('placeholder')).toBe('All Labels')
		})

		it('should update templateItemsStore.filter and reset Name, Status, Type, and Labels together', async () => {
			const store = useTemplateItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(TemplateItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			const autocompletes = wrapper.findAllComponents({ name: 'AppInputAutocomplete' })
			const labelsFilter = wrapper.findComponent({ name: 'AppFilterLabels' })

			await autocompletes[0].vm.$emit('update:modelValue', 0)
			await flushPromises()
			expect(store.filter.adm_status).toBe(0)

			await autocompletes[0].vm.$emit('update:modelValue', 1)
			await autocompletes[1].vm.$emit('update:modelValue', ['snmp', 'http'])
			await labelsFilter.vm.$emit('update:modelValue', '{"env":"prod"}')
			await flushPromises()

			expect(findResetButton()).toBeDefined()
			expect(store.filter.adm_status).toBe(1)
			expect(store.filter.types).toEqual(['snmp', 'http'])
			expect(store.filter.labels).toBe('{"env":"prod"}')

			store.filter.name = 'cpu'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			fetchItemsSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.adm_status).toBeUndefined()
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchItemsSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset templateItemsStore filter and query state on unmount without extra fetch', async () => {
			const store = useTemplateItemsStore()
			const fetchItemsSpy = vi.spyOn(store, 'fetchItems')
			const wrapper = mount(TemplateItemsIndex, { global: { stubs: globalStubs } })
			await flushPromises()

			store.filter.adm_status = 1
			store.filter.types = ['snmp' as any]
			store.filter.labels = '{"env":"prod"}'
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
			expect(store.filter.types).toBeUndefined()
			expect(store.filter.labels).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.exclusivity).toEqual(['template'])
			expect(store.filter.limit).toBe(initialLimit)
			expect(fetchItemsSpy).not.toHaveBeenCalled()
		})
	})

	describe('Pipeline Cleanup', () => {
		it('should show Reset button in PipelineTable when search is active and reset Name in one fetch', async () => {
			const store = usePipelineStore()
			const fetchPipelinesSpy = vi.spyOn(store, 'fetchPipelines')
			const wrapper = mount(PipelineTable, { global: { stubs: globalStubs } })
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.name = 'telemetry'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchPipelinesSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchPipelinesSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset pipelineStore filter and currentPipeline on unmount without extra fetch', async () => {
			const store = usePipelineStore()
			const fetchPipelinesSpy = vi.spyOn(store, 'fetchPipelines')
			const wrapper = mount(PipelineIndex, { global: { stubs: globalStubs } })
			await flushPromises()

			store.filter.name = 'telemetry'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentPipeline = { id: 'pipe-1', name: 'Telemetry' } as any
			const initialLimit = store.filter.limit

			fetchPipelinesSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentPipeline).toBeNull()
			expect(fetchPipelinesSpy).not.toHaveBeenCalled()
		})
	})

	describe('User Management Cleanup', () => {
		it('should show Reset button in UserToolbar and perform single fetch on reset, pagination, and sort', async () => {
			const store = useUsersStore()
			const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
			const { UserToolbar: _t, UserTable: _tb, ...stubsWithoutUsers } = globalStubs
			const wrapper = mount(UserManagementIndex, {
				global: { stubs: stubsWithoutUsers }
			})
			await flushPromises()

			const toolbar = wrapper.findComponent(UserToolbar)
			const findResetButton = () =>
				toolbar.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.username = 'admin'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchUsersSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.username).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			fetchUsersSpy.mockClear()
			const appTable = wrapper.findComponent(AppTable)
			appTable.vm.$emit('update:page', { limit: 25, offset: 25, page: 2 })
			await flushPromises()
			expect(store.pagination.currentPage).toBe(2)
			expect(store.pagination.rows).toBe(25)
			expect(mockRoute.query).toEqual({ page: '2', limit: '25' })
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			fetchUsersSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'user', order: 'desc' })
			await flushPromises()
			expect(store.filter.order_by).toBe('username')
			expect(store.filter.order_dir).toBe('desc')
			expect(mockRoute.query).toEqual({
				page: '2',
				limit: '25',
				order_by: 'username',
				order_dir: 'desc'
			})
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			wrapper.unmount()
		})

		it('should preserve page and not trigger delayed search refetch on external Back/Forward route change', async () => {
			vi.useFakeTimers()
			try {
				const store = useUsersStore()
				const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
				mockRoute.query = { username: 'alice', page: '2' }
				const { UserToolbar: _t, UserTable: _tb, ...stubsWithoutUsers } = globalStubs
				const wrapper = mount(UserManagementIndex, {
					global: { stubs: stubsWithoutUsers }
				})
				await flushPromises()

				fetchUsersSpy.mockClear()
				mockRoute.query = { username: 'bob', page: '3' }
				await nextTick()
				await flushPromises()

				expect(store.filter.username).toBe('bob')
				expect(store.pagination.currentPage).toBe(3)
				expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

				vi.advanceTimersByTime(600)
				await flushPromises()

				expect(store.pagination.currentPage).toBe(3)
				expect(mockRoute.query).toEqual({ username: 'bob', page: '3' })
				expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

				wrapper.unmount()
			} finally {
				vi.useRealTimers()
			}
		})

		it('should reset usersStore filter and currentUser on unmount without extra fetch', async () => {
			const store = useUsersStore()
			const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
			const wrapper = mount(UserManagementIndex, { global: { stubs: globalStubs } })
			await flushPromises()

			store.filter.username = 'admin'
			store.filter.order_by = 'username'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentUser = { user_id: 'user-1', username: 'admin' } as any
			const initialLimit = store.filter.limit

			fetchUsersSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.username).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentUser).toBeNull()
			expect(fetchUsersSpy).not.toHaveBeenCalled()
		})
	})

	describe('Review Fix Regressions', () => {
		it('should not call endpointsStore.fetchHosts when mounting EndpointForm', async () => {
			const store = useEndpointsStore()
			const fetchHostsSpy = vi.spyOn(store, 'fetchHosts')

			mount(EndpointForm, { global: { stubs: globalStubs } })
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

			const wrapperEmpty = mount(TemplateItemsTable, { global: { stubs: globalStubs } })
			await flushPromises()
			expect(fetchItemsSpy).toHaveBeenCalledWith(undefined)
			wrapperEmpty.unmount()

			fetchItemsSpy.mockClear()
			mockRoute.query = { cluster: 'Cluster A' }
			vi.spyOn(appHelper, 'getClusterValue').mockReturnValueOnce('http://cluster-a.test')

			const wrapperWithCluster = mount(TemplateItemsTable, {
				global: { stubs: globalStubs }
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

			const epWrapper = mount(EndpointTable, { global: { stubs: globalStubs } })
			const lsWrapper = mount(ListenerTable, { global: { stubs: globalStubs } })
			const sinkWrapper = mount(SinkTable, { global: { stubs: globalStubs } })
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

			const wrapper = mount(ItemsTable, { global: { stubs: globalStubs } })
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
