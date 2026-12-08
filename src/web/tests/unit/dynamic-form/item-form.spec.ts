// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ItemForm from '@/components/configuration/items/Form.vue'
import { useItemsStore } from '@/stores/items.store'
import { FormMode } from '@@/shared/types/app.type'
import { ItemCategory, ItemType } from '@@/shared/types/item.type'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'
import SwitchControl from '@/components/app/dynamic-zod-form/renderers/SwitchControl.vue'
import UnionControl from '@/components/app/dynamic-zod-form/renderers/UnionControl.vue'
import AppInputJson from '@/components/app/input/Json.vue'

vi.mock('vue-router', () => ({
	useRoute: () => ({ query: {}, params: {} })
}))

describe('Item DynamicZodForm Integration', () => {
	const DEFAULT_ENDPOINT_ID = '11111111-1111-4111-a111-111111111111'
	const DEFAULT_SNMP_CONFIG = { type: 'snmp', config: { oid: '1.3.6.1.2.1.1.1.0' } }

	const commonStubs = {
		'b-card': {
			template: '<div><slot name="header"/><slot/><slot name="footer"/></div>'
		},
		'b-icon': true,
		'b-heading': { template: '<div><slot/></div>' },
		'b-checkbox': { template: '<div><slot/></div>' },
		'b-flex': { template: '<div><slot/></div>' },
		'b-flex-item': { template: '<div><slot/></div>' },
		'b-button': {
			template: '<button type="button"><slot/></button>'
		},
		UiSwitch: true,
		'ui-switch': true,
		'b-switch': true,
		'b-alert': true,
		AppInputCluster: true,
		AppInputHost: true,
		AppInputSelect: true,
		AppInputEndpoint: true,
		AppInputListener: true,
		AppInputLabel: true,
		AppInputText: true,
		AppInputJson: true
	}

	const AppInputTextLabelMock = {
		name: 'AppInputText',
		props: ['modelValue', 'label', 'type'],
		template:
			'<div class="app-input-text-mock" :data-label="label" :data-value="modelValue">{{ label }}: {{ modelValue }}</div>'
	}

	const createHostItem = (overrides: Record<string, any> = {}) => ({
		item_id: 'host-item-1',
		host_id: 'host-uuid-1',
		name: 'Host Item',
		schedule: '30s',
		timeout_ms: 1000,
		adm_status: 1,
		flags: 0,
		labels: {},
		endpoint_id: DEFAULT_ENDPOINT_ID,
		config: structuredClone(DEFAULT_SNMP_CONFIG),
		...overrides
	})

	const createAppliedTemplateItem = (overrides: Record<string, any> = {}) => ({
		item_id: 'applied-item-1',
		host_id: 'host-uuid-1',
		template_item_id: 'tmpl-item-uuid-1',
		name: null,
		resolved_name: 'Inherited Root Item',
		schedule: null,
		resolved_schedule: '30s',
		timeout_ms: null,
		resolved_timeout_ms: 1000,
		retry: null,
		flags: 0,
		adm_status: 1,
		endpoint_id: DEFAULT_ENDPOINT_ID,
		labels: {},
		config: structuredClone(DEFAULT_SNMP_CONFIG),
		...overrides
	})

	const createTemplateItem = (overrides: Record<string, any> = {}) => ({
		item_id: 'tmpl-inherited-item-1',
		template_id: 'tmpl-child-uuid-1',
		template_item_id: 'tmpl-parent-item-uuid-1',
		name: null,
		resolved_name: 'Parent Template Item',
		schedule: null,
		resolved_schedule: '60s',
		timeout_ms: null,
		resolved_timeout_ms: 2500,
		retry: null,
		flags: 0,
		adm_status: 1,
		labels: {},
		config: structuredClone(DEFAULT_SNMP_CONFIG),
		...overrides
	})

	const mountItemForm = async (
		options: {
			mode?: FormMode
			isTemplateContext?: boolean
			currentItem?: any
			stubs?: Record<string, any>
			setupStore?: (store: ReturnType<typeof useItemsStore>) => void
		} = {}
	) => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useItemsStore()
		store.itemsFormMode = options.mode ?? FormMode.ADD

		if (options.currentItem) {
			store.currentItem = options.currentItem
			store.fetchItemById = vi.fn().mockResolvedValue(options.currentItem)
		}

		store.fetchHosts = vi.fn().mockResolvedValue([])
		store.fetchTemplates = vi.fn().mockResolvedValue([])

		const submitted: { id: any; payload: any; clusters?: any } = {
			id: null,
			payload: null,
			clusters: undefined
		}

		const captureSubmit = (id: any, payload: any, clusters?: any) => {
			submitted.id = id
			submitted.payload = payload
			submitted.clusters = clusters
			return Promise.resolve({ item_id: id ?? 'created-item-1', success: true })
		}

		store.createItemForHost = vi.fn().mockImplementation(captureSubmit)
		store.updateItemHost = vi.fn().mockImplementation(captureSubmit)
		store.updateItemApliedTemplate = vi.fn().mockImplementation(captureSubmit)
		store.updateItemTemplate = vi.fn().mockImplementation(captureSubmit)

		options.setupStore?.(store)

		const wrapper = mount(ItemForm, {
			props: { isTemplateContext: options.isTemplateContext ?? false },
			global: {
				plugins: [pinia],
				stubs: options.stubs ? { ...commonStubs, ...options.stubs } : commonStubs
			}
		})

		await flushPromises()

		return { wrapper, vm: wrapper.vm as any, store, submitted }
	}

	it('should render ItemForm with DynamicZodForm in ADD mode for Host Item', async () => {
		const { wrapper, vm } = await mountItemForm()

		expect(wrapper.findComponent(DynamicZodForm).exists()).toBe(true)
		expect(vm.form.adm_status).toBe(1)
		expect(vm.form.flags).toBe(0)
		expect(wrapper.text()).toContain('Create Item for Host')
		expect(wrapper.text()).not.toContain('No applicable renderer found')
		expect(
			wrapper.findComponent({ name: 'UiSwitch' }).exists() ||
				wrapper.findComponent({ name: 'b-switch' }).exists() ||
				wrapper.html().includes('switch')
		).toBe(true)
		expect(
			wrapper.findComponent({ name: 'AppInputLabel' }).exists() ||
				wrapper.html().includes('app-input-label')
		).toBe(true)
	})

	it('should render ItemForm with DynamicZodForm in ADD mode for Template Item', async () => {
		const { wrapper, vm } = await mountItemForm({ isTemplateContext: true })

		expect(wrapper.findComponent(DynamicZodForm).exists()).toBe(true)
		expect(vm.isTemplateContext).toBe(true)
		expect(wrapper.text()).toContain('Create Item for Template')
		expect(wrapper.text()).not.toContain('No applicable renderer found')
	})

	it('should render ItemForm with SNMP in UPDATE mode and validate submit payload', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createHostItem({
				item_id: 'item-host-1',
				name: 'CPU Load Item',
				timeout_ms: 2000,
				host_id: 'host-123',
				endpoint_id: '11111111-2222-4333-8444-555555555555',
				labels: { env: 'prod' },
				config: { type: 'snmp', config: { oid: '1.3.6.1.4.1.2021.10.1.3.1' } }
			})
		})

		expect(vm.form.name).toBe('CPU Load Item')
		expect(vm.form.host_id).toBe('host-123')
		expect(vm.form.schedule).toBe('30s')
		expect(vm.form.timeout_ms).toBe(2000)
		expect(vm.form.config.type).toBe('snmp')
		expect(vm.form.config.config.oid).toBe('1.3.6.1.4.1.2021.10.1.3.1')
		expect(vm.isEndpointRequiredForType).toBe(true)
		expect(vm.isListenerRequiredForType).toBe(false)

		const hostInput = wrapper.findComponent({ name: 'AppInputHost' })
		expect(hostInput.exists()).toBe(true)
		expect(hostInput.props('modelValue')).toBe('host-123')

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateItemHost).toHaveBeenCalled()
		expect(submitted.id).toBe('item-host-1')
		expect(submitted.payload.name).toBe('CPU Load Item')
		expect(submitted.payload.endpoint_id).toBe('11111111-2222-4333-8444-555555555555')
		expect(submitted.payload.config.config.oid).toBe('1.3.6.1.4.1.2021.10.1.3.1')
	})

	it('should deserialize existing dummy item data (attrs tuple array, body object, and ISO datetime) to form format', async () => {
		const { vm } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createHostItem({
				item_id: 'dummy-item-1',
				name: 'Existing Dummy Item',
				schedule: '60s',
				timeout_ms: 5000,
				host_id: 'host-111',
				endpoint_id: undefined,
				config: {
					type: 'dummy',
					config: {
						count: 2,
						payload: {
							row: {
								observed_time: '2026-10-07T12:34:56Z',
								severity: 'warn',
								source_ip: '10.0.0.1',
								source_port: 8080,
								body: { String: 'existing warning log' },
								attrs: [[{ String: 'cluster' }, { String: { String: 'sg-prod' } }]]
							}
						}
					}
				}
			})
		})

		expect(vm.form.name).toBe('Existing Dummy Item')
		expect(vm.form.config.type).toBe('dummy')
		const row = vm.form.config.config.payload.row
		expect(row.observed_time).toBe('2026-10-07')
		expect(row.body).toEqual({ String: 'existing warning log' })
		expect(row.attrs).toEqual([[{ String: 'cluster' }, { String: { String: 'sg-prod' } }]])
		expect(row.severity).toBe('warn')
		expect(row.source_ip).toBe('10.0.0.1')
		expect(row.source_port).toBe(8080)
	})

	it('should persist and serialize typed attributes (String, Int64, Double, Bool, Null) according to Zod LogRowOwned schema', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		vm.form.name = 'Typed Dummy Attrs Item'
		vm.form.schedule = '15s'
		vm.form.timeout_ms = 2000
		vm.form.host_id = '22222222-2222-4222-8222-222222222222'
		vm.form.config = {
			type: ItemType.DUMMY,
			config: {
				count: 1,
				payload: {
					row: {
						observed_time: '2026-10-07',
						severity: 'debug',
						source_ip: '10.10.10.10',
						source_port: 9090,
						body: 'typed attributes test',
						attrs: [
							[{ String: 'service' }, { String: { String: 'payments' } }],
							[{ String: 'status_code' }, { Int64: 200 }],
							[{ String: 'duration_ms' }, { Double: 12.34 }],
							[{ String: 'is_active' }, { Bool: true }],
							[{ String: 'optional_meta' }, 'Null']
						]
					}
				}
			}
		}
		await flushPromises()

		expect(wrapper.text()).not.toContain('No applicable renderer found')

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalled()
		expect(submitted.payload.config.config.payload.row.attrs).toEqual([
			[{ String: 'service' }, { String: { String: 'payments' } }],
			[{ String: 'status_code' }, { Int64: 200 }],
			[{ String: 'duration_ms' }, { Double: 12.34 }],
			[{ String: 'is_active' }, { Bool: true }],
			[{ String: 'optional_meta' }, 'Null']
		])
	})

	it('should persist and serialize body field according to ZStringOwned schema ({ String: string } or null)', async () => {
		const { vm, submitted } = await mountItemForm()

		vm.form.name = 'Dummy Body Test'
		vm.form.schedule = '10s'
		vm.form.timeout_ms = 1000
		vm.form.host_id = '33333333-3333-3333-3333-333333333333'
		vm.form.config = {
			type: ItemType.DUMMY,
			config: {
				count: 1,
				payload: { row: { body: { String: 'Sample log body' }, attrs: [] } }
			}
		}
		await flushPromises()

		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(submitted.payload.config.config.payload.row.body).toEqual({
			String: 'Sample log body'
		})

		vm.form.config.config.payload.row.body = '   '
		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(submitted.payload.config.config.payload.row.body).toBeNull()

		vm.form.config.config.payload.row.body = { SmolStr: 'From smolstr' }
		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(submitted.payload.config.config.payload.row.body).toEqual({
			SmolStr: 'From smolstr'
		})
	})

	it('should validate Zod schema and submit Dummy item when triggered via triggerSubmit() on a new form', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Dummy Through TriggerSubmit'
		vm.form.schedule = '10s'
		vm.form.timeout_ms = 3000
		vm.form.config = {
			type: 'dummy',
			config: {
				count: 1,
				payload: {
					row: {
						observed_time: '2026-10-07T00:00:00Z',
						severity: 'info',
						source_ip: '192.168.1.100',
						source_port: 514,
						body: { String: 'Hello dummy log' },
						attrs: [
							[{ String: 'service' }, { String: { String: 'auth' } }],
							[{ String: 'tier' }, { String: { String: 'backend' } }]
						]
					}
				}
			}
		}
		await flushPromises()

		expect(wrapper.text()).not.toContain('No applicable renderer found')
		expect(wrapper.findComponent(AppInputJson).exists()).toBe(true)
		expect(wrapper.findComponent({ name: 'DynamicZodForm' }).exists()).toBe(true)

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.name).toBe('Dummy Through TriggerSubmit')
		expect(submitted.payload.config.type).toBe('dummy')
		const row = submitted.payload.config.config.payload.row
		expect(row.observed_time).toBe('2026-10-07T00:00:00Z')
		expect(row.severity).toBe('info')
		expect(row.source_ip).toBe('192.168.1.100')
		expect(row.source_port).toBe(514)
		expect(row.body).toEqual({ String: 'Hello dummy log' })
		expect(Array.isArray(row.attrs)).toBe(true)
		expect(row.attrs).toHaveLength(2)
		expect(row.attrs).toContainEqual([{ String: 'service' }, { String: { String: 'auth' } }])
		expect(row.attrs).toContainEqual([{ String: 'tier' }, { String: { String: 'backend' } }])
	})

	it('should prevent submit and display hostError if host_id is empty in Host Item ADD mode', async () => {
		const { wrapper, vm } = await mountItemForm()

		vm.form.host_id = ''
		vm.form.name = 'Test Item Without Host'
		vm.form.schedule = '10s'
		vm.form.timeout_ms = 1000

		await vm.triggerSubmit()
		await flushPromises()

		expect(wrapper.findComponent({ name: 'AppInputHost' }).props('error')).toBe(
			'Host is required'
		)
	})

	it('should hide endpoint, show listener, and validate listener_id when module is changed to listener', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Listener Item Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.endpoint_id = 'previous-endpoint-id'

		wrapper.findComponent(DynamicZodForm).vm.$emit('update:modelValue', {
			...vm.form,
			config: { type: 'listener', config: {} }
		})
		await flushPromises()

		expect(vm.form.config.type).toBe('listener')
		expect(vm.isEndpointRequiredForType).toBe(false)
		expect(vm.isListenerRequiredForType).toBe(true)
		expect(vm.form.endpoint_id).toBeUndefined()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).not.toHaveBeenCalled()
		expect(wrapper.findComponent({ name: 'AppInputListener' }).props('error')).toBe(
			'Listener is required'
		)

		vm.form.listener_id = '22222222-2222-4222-8222-222222222222'
		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.listener_id).toBe('22222222-2222-4222-8222-222222222222')
		expect(submitted.payload.endpoint_id).toBeUndefined()
		expect(submitted.payload.config.type).toBe('listener')
	})

	it('should hide receiver and allow direct submission when module is changed to dummy', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Direct Dummy Item'
		vm.form.schedule = '15s'
		vm.form.timeout_ms = 1000
		vm.form.endpoint_id = 'some-endpoint-id'

		wrapper.findComponent(DynamicZodForm).vm.$emit('update:modelValue', {
			...vm.form,
			config: {
				type: 'dummy',
				config: {
					count: 1,
					payload: {
						row: {
							observed_time: null,
							severity: 'info',
							source_ip: null,
							source_port: null,
							body: null,
							attrs: []
						}
					}
				}
			}
		})
		await flushPromises()

		expect(vm.form.config.type).toBe('dummy')
		expect(vm.isEndpointRequiredForType).toBe(false)
		expect(vm.isListenerRequiredForType).toBe(false)
		expect(vm.form.endpoint_id).toBeUndefined()
		expect(vm.form.listener_id).toBeUndefined()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.name).toBe('Direct Dummy Item')
		expect(submitted.payload.config.type).toBe('dummy')
		expect(submitted.payload.config.config.payload.row.severity).toBe('info')
		expect(submitted.payload.endpoint_id).toBeUndefined()
		expect(submitted.payload.listener_id).toBeUndefined()
	})

	it('should require endpoint_id and hide listener_id when module is icmp (non-dummy and non-listener)', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'ICMP Item Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.listener_id = 'previous-listener-id'

		wrapper.findComponent(DynamicZodForm).vm.$emit('update:modelValue', {
			...vm.form,
			config: { type: 'icmp', config: { count: 3, interval: 200, payload_size: 56 } }
		})
		await flushPromises()

		expect(vm.form.config.type).toBe('icmp')
		expect(vm.isEndpointRequiredForType).toBe(true)
		expect(vm.isListenerRequiredForType).toBe(false)
		expect(vm.form.listener_id).toBeUndefined()
		expect(wrapper.findComponent({ name: 'AppInputEndpoint' }).exists()).toBe(true)
		expect(wrapper.findComponent({ name: 'AppInputListener' }).exists()).toBe(false)

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).not.toHaveBeenCalled()
		expect(wrapper.findComponent({ name: 'AppInputEndpoint' }).props('error')).toBe(
			'Endpoint is required'
		)

		vm.form.endpoint_id = '33333333-3333-4333-8333-333333333333'
		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.endpoint_id).toBe('33333333-3333-4333-8333-333333333333')
		expect(submitted.payload.listener_id).toBeUndefined()
		expect(submitted.payload.config.type).toBe('icmp')
	})

	it('should reset stale snmp config to icmp defaults when switching module to icmp', async () => {
		const { vm } = await mountItemForm()

		vm.form.config = structuredClone(DEFAULT_SNMP_CONFIG)
		await flushPromises()

		vm.form.config.type = 'icmp'
		await flushPromises()

		expect(vm.form.config.config).toEqual({
			count: 3,
			interval: 200,
			ip_version: 'any',
			payload_size: 56
		})
		expect(vm.form.config.config.oid).toBeUndefined()
	})

	it('should populate retry in UPDATE mode and include normalized retry in submit payload', async () => {
		const initialRetry = {
			max_retries: 4,
			initial_interval: 15000,
			max_interval: 60000,
			multiplier: 2,
			jitter: 0.2,
			clamp_to_schedule: false
		}
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createHostItem({
				item_id: 'retry-item-1',
				name: 'Retry Test Item',
				retry: { ...initialRetry }
			})
		})

		expect(vm.form.retry).toEqual(initialRetry)

		vm.form.retry.max_retries = '5'
		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toEqual({ ...initialRetry, max_retries: 5 })
	})

	it('should strip whitespace-only retry numeric values instead of coercing to 0 and coerce ICMP string numbers', async () => {
		const { vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'ICMP Whitespace Retry Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.config.type = 'icmp'
		await flushPromises()

		vm.form.endpoint_id = '33333333-3333-4333-8333-333333333333'
		vm.form.retry = {
			max_retries: '   ',
			initial_interval: '',
			max_interval: '  ',
			multiplier: '',
			jitter: '',
			clamp_to_schedule: ''
		}
		vm.form.config.config = { count: '4', interval: '250', payload_size: '64' }
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toBeNull()
		expect(submitted.payload.config.config).toEqual({
			count: 4,
			interval: 250,
			ip_version: 'any',
			payload_size: 64
		})
	})

	it('should reject non-numeric retry values instead of silently stripping them', async () => {
		const { vm, store } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Invalid Retry Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.endpoint_id = '33333333-3333-4333-8333-333333333333'
		vm.form.config = structuredClone(DEFAULT_SNMP_CONFIG)
		vm.form.retry = { max_retries: 'abc' }
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).not.toHaveBeenCalled()
	})

	it('should normalize whitespace-only expect_every to null instead of 0 on listener item', async () => {
		const { vm, store, submitted } = await mountItemForm()

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Listener Expect Every Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.config.type = 'listener'
		await flushPromises()

		vm.form.listener_id = '44444444-4444-4444-8444-444444444444'
		vm.form.config.config = { expect_every: '   ' }
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.config.config.expect_every).toBeNull()
	})

	it('should expose inherited retry placeholders from resolved_retry and keep retry null when untouched on Applied Template', async () => {
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-retry-item-1',
				resolved_name: 'Inherited Item',
				resolved_retry: {
					max_retries: 5,
					initial_interval: 10000,
					max_interval: 60000,
					multiplier: 2,
					jitter: 0.1,
					clamp_to_schedule: true
				}
			})
		})

		expect(vm.activeHints['retry.max_retries']?.placeholder).toBe('Inherited: 5')
		expect(vm.activeHints['retry.initial_interval']?.placeholder).toBe('Inherited: 10000')
		expect(vm.activeHints['retry.max_interval']?.placeholder).toBe('Inherited: 60000')
		expect(vm.activeHints['retry.multiplier']?.placeholder).toBe('Inherited: 2')
		expect(vm.activeHints['retry.jitter']?.placeholder).toBe('Inherited: 0.1')

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toBeNull()
	})

	it('should display retry.clamp_to_schedule as checked by default when retry is enabled and allow toggling to false', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm()

		expect(vm.form.retry).toBeNull()

		const retryUnion = wrapper
			.findAllComponents(UnionControl)
			.find((c) => c.props('path') === 'retry')
		expect(retryUnion).toBeDefined()
		retryUnion!.findComponent({ name: 'Checkbox' }).vm.$emit('update:checked', true)
		await flushPromises()

		const clampSwitch = wrapper
			.findAllComponents(SwitchControl)
			.find((c) => c.props('path') === 'retry.clamp_to_schedule')
		expect(clampSwitch).toBeDefined()
		expect(clampSwitch!.text()).toContain('Active')
		expect(vm.form.retry).toEqual({})

		clampSwitch!.findComponent({ name: 'UiSwitch' }).vm.$emit('update:checked', false)
		await flushPromises()

		expect(vm.form.retry?.clamp_to_schedule).toBe(false)
		expect(clampSwitch!.text()).toContain('Inactive')

		vm.form.host_id = 'test-host-id'
		vm.form.name = 'Retry Switch Toggle Test'
		vm.form.schedule = '30s'
		vm.form.timeout_ms = 1000
		vm.form.config = structuredClone(DEFAULT_SNMP_CONFIG)
		await flushPromises()

		vm.form.endpoint_id = '33333333-3333-4333-8333-333333333333'
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.createItemForHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry.clamp_to_schedule).toBe(false)
	})

	it('should reflect inherited resolved_retry.clamp_to_schedule false on Applied Template without mutating retry', async () => {
		const { wrapper, vm } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-retry-clamp-false',
				resolved_name: 'Inherited Clamp False Item',
				resolved_retry: {
					max_retries: 3,
					initial_interval: 5000,
					max_interval: 30000,
					multiplier: 1.5,
					jitter: 0.2,
					clamp_to_schedule: false
				}
			})
		})

		expect(vm.activeHints['retry.clamp_to_schedule']?.defaultValue).toBe(false)
		expect(vm.form.retry).toBeNull()

		const retryUnion = wrapper
			.findAllComponents(UnionControl)
			.find((c) => c.props('path') === 'retry')
		expect(retryUnion).toBeDefined()
		retryUnion!.findComponent({ name: 'Checkbox' }).vm.$emit('update:checked', true)
		await flushPromises()

		const clampSwitch = wrapper
			.findAllComponents(SwitchControl)
			.find((c) => c.props('path') === 'retry.clamp_to_schedule')
		expect(clampSwitch).toBeDefined()
		expect(clampSwitch!.text()).toContain('Inactive')
		expect(vm.form.retry).toEqual({})
	})

	it('should expose inherited placeholders and resolved_retry hints for TEMPLATE_INHERITED items', async () => {
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			isTemplateContext: true,
			currentItem: createTemplateItem({
				resolved_retry: {
					max_retries: 4,
					initial_interval: 15000,
					max_interval: 45000,
					multiplier: 2,
					jitter: 0.25,
					clamp_to_schedule: false
				}
			})
		})

		expect(vm.category).toBe(ItemCategory.TEMPLATE_INHERITED)
		expect(vm.activeHints.name?.placeholder).toBe('Inherited: Parent Template Item')
		expect(vm.activeHints.schedule?.placeholder).toBe('Inherited: 60s')
		expect(vm.activeHints.timeout_ms?.placeholder).toBe('Inherited: 2500')
		expect(vm.activeHints['retry.max_retries']?.placeholder).toBe('Inherited: 4')
		expect(vm.activeHints['retry.initial_interval']?.placeholder).toBe('Inherited: 15000')
		expect(vm.activeHints['retry.max_interval']?.placeholder).toBe('Inherited: 45000')
		expect(vm.activeHints['retry.multiplier']?.placeholder).toBe('Inherited: 2')
		expect(vm.activeHints['retry.jitter']?.placeholder).toBe('Inherited: 0.25')
		expect(vm.activeHints['retry.clamp_to_schedule']?.defaultValue).toBe(false)

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toBeNull()
	})

	it('should classify a root template item (template_id set, template_item_id null) as TEMPLATE_ROOT in UPDATE mode', async () => {
		const { vm } = await mountItemForm({
			mode: FormMode.UPDATE,
			isTemplateContext: true,
			currentItem: createTemplateItem({
				item_id: 'tmpl-root-item-1',
				template_id: 'tmpl-root-uuid-1',
				template_item_id: null,
				name: 'Root Template Item',
				resolved_name: 'Root Template Item',
				schedule: '60',
				resolved_schedule: '60',
				timeout_ms: 5000,
				resolved_timeout_ms: 5000
			})
		})

		expect(vm.category).toBe(ItemCategory.TEMPLATE_ROOT)
		expect(vm.isFieldsRequired).toBe(true)
		expect(vm.activeHints.schedule?.placeholder).toBe('30')
		expect(vm.activeHints.timeout_ms?.placeholder).toBe('1000')
	})

	it('should backfill omitted retry fields from resolved_retry on partial override for APPLIED_TEMPLATE', async () => {
		const inheritedRetry = {
			max_retries: 4,
			initial_interval: 15000,
			max_interval: 45000,
			multiplier: 2,
			jitter: 0.25,
			clamp_to_schedule: false
		}
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-partial-retry-1',
				resolved_name: 'Applied Partial Retry Item',
				resolved_retry: { ...inheritedRetry }
			})
		})

		vm.form.retry = { max_retries: '5' }
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toEqual({ ...inheritedRetry, max_retries: 5 })
	})

	it('should backfill omitted retry fields from resolved_retry on partial override for TEMPLATE_INHERITED', async () => {
		const inheritedRetry = {
			max_retries: 3,
			initial_interval: 12000,
			max_interval: 60000,
			multiplier: 1.5,
			jitter: 0.1,
			clamp_to_schedule: false
		}
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			isTemplateContext: true,
			currentItem: createTemplateItem({
				item_id: 'tmpl-partial-retry-1',
				resolved_name: 'Inherited Partial Retry Item',
				resolved_retry: { ...inheritedRetry }
			})
		})

		vm.form.retry = { initial_interval: '20000' }
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toEqual({ ...inheritedRetry, initial_interval: 20000 })
	})

	it('should fall back to schema default when clearing a field on an item that already owns a retry override', async () => {
		const ownRetry = {
			max_retries: 5,
			initial_interval: 15000,
			max_interval: 45000,
			multiplier: 2,
			jitter: 0.25,
			clamp_to_schedule: false
		}
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-existing-retry-1',
				resolved_name: 'Applied Existing Retry Item',
				retry: { ...ownRetry },
				resolved_retry: { ...ownRetry }
			})
		})

		expect(vm.activeHints['retry.max_retries']?.placeholder).toBe('2')
		expect(vm.activeHints['retry.initial_interval']?.placeholder).toBe('30000')
		expect(vm.activeHints['retry.clamp_to_schedule']?.defaultValue).toBeUndefined()

		vm.form.retry.initial_interval = ''
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toEqual({ ...ownRetry, initial_interval: 30000 })
	})

	it('should preserve non-numeric dummy count so Zod rejects it instead of silently clearing it', async () => {
		const { vm } = await mountItemForm({ mode: FormMode.ADD })

		const transformed = vm.transformFormData({
			...vm.form,
			config: {
				type: 'dummy',
				config: {
					count: 'abc',
					payload: { row: { severity: 'info', attrs: [] } }
				}
			}
		})

		expect(transformed.config.config.count).toBe('abc')
		expect(vm.activeSchema.safeParse(transformed).success).toBe(false)
	})

	it('should render edit form for Applied Item Template with matching field order and display resolved_schedule and resolved_timeout_ms as placeholders', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({ item_id: 'applied-item-123' })
		})

		expect(vm.category).toBe(ItemCategory.APPLIED_TEMPLATE)

		expect(vm.activeHints.name?.order).toBe(1)
		expect(vm.activeHints.flags?.order).toBe(2)
		expect(vm.activeHints.schedule?.order).toBe(3)
		expect(vm.activeHints.timeout_ms?.order).toBe(4)
		expect(vm.activeHints.endpoint_id?.order).toBe(5)
		expect(vm.activeHints.listener_id?.order).toBe(6)
		expect(vm.activeHints.adm_status?.order).toBe(7)
		expect(vm.activeHints.labels?.order).toBe(8)
		expect(vm.activeHints.config?.order).toBe(9)

		expect(vm.activeHints.name?.placeholder).toBe('Inherited: Inherited Root Item')
		expect(vm.activeHints.schedule?.placeholder).toBe('Inherited: 30s')
		expect(vm.activeHints.timeout_ms?.placeholder).toBe('Inherited: 1000')
		expect(vm.activeHints.schedule?.label).toBe('Schedule (Seconds)')
		expect(vm.activeHints.timeout_ms?.label).toBe('Timeout (ms)')

		expect(vm.form.name).toBe('')
		expect(vm.form.schedule).toBeNull()
		expect(vm.form.timeout_ms).toBeNull()

		const hostInput = wrapper.findComponent({ name: 'AppInputHost' })
		expect(hostInput.exists()).toBe(true)
		expect(hostInput.props('disabled')).toBe(true)

		expect(wrapper.find('#union-check-timeout_ms').exists()).toBe(false)
		const timeoutInput = wrapper
			.findAllComponents({ name: 'AppInputText' })
			.find((c) => c.props('label') === 'Timeout (ms)')
		expect(timeoutInput?.exists()).toBe(true)
		expect(timeoutInput?.props('type')).toBe('number')
		expect(timeoutInput?.props('placeholder')).toBe('Inherited: 1000')
		expect(timeoutInput?.props('required')).toBe(false)
		expect(timeoutInput?.props('error')).toBe('')

		const scheduleInput = wrapper
			.findAllComponents({ name: 'AppInputText' })
			.find((c) => c.props('label') === 'Schedule (Seconds)')
		expect(scheduleInput?.exists()).toBe(true)
		expect(scheduleInput?.props('required')).toBe(false)
		expect(scheduleInput?.props('error')).toBe('')

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.id).toBe('applied-item-123')
		expect(submitted.payload.name).toBeNull()
		expect(submitted.payload.schedule).toBeNull()
		expect(submitted.payload.timeout_ms).toBeNull()
	})

	it('should send new values when user provides override for schedule and timeout_ms in Applied Item Template', async () => {
		const { vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-item-456',
				endpoint_id: undefined
			})
		})

		vm.form.schedule = '60s'
		vm.form.timeout_ms = 5000
		vm.form.name = 'Custom Name Override'

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.id).toBe('applied-item-456')
		expect(submitted.payload.name).toBe('Custom Name Override')
		expect(submitted.payload.schedule).toBe('60s')
		expect(submitted.payload.timeout_ms).toBe(5000)
	})

	it('should default timeout_ms to 1000 for Host Item in ADD mode and not show premature validation errors', async () => {
		const AppInputTextErrorMock = {
			name: 'AppInputText',
			props: ['modelValue', 'error', 'required', 'label', 'type'],
			template:
				'<div class="app-input-text-mock" :data-error="error || \'\'">{{ label }}: {{ modelValue }}</div>'
		}

		const { wrapper, vm } = await mountItemForm({
			stubs: { AppInputText: AppInputTextErrorMock }
		})

		expect(vm.form.timeout_ms).toBe(1000)

		const timeoutComp = wrapper
			.findAllComponents(AppInputTextErrorMock)
			.find((c) => c.props('label') === 'Timeout (ms)')
		expect(timeoutComp?.exists()).toBe(true)
		expect(timeoutComp?.props('error')).toBeFalsy()
	})

	it('should render SNMP Walk OIDs and recursive nested chains after async fetchItemById in UPDATE mode', async () => {
		const listRow = {
			item_id: '01a20fa4-14a0-718f-a79b-b808e2b34b6e',
			host_id: '01a20fa4-149a-7767-af26-db6c062110b6',
			endpoint_id: '01a20fa4-149d-7089-add7-1aba6547b8d3',
			type: 'snmp_walk',
			flags: 0,
			adm_status: 1,
			name: 'ospfIfTable',
			schedule: 'never',
			timeout_ms: 1200000,
			labels: { prod_schedule: 'never' }
		}
		const detailItem = {
			...listRow,
			config: {
				chunk_size: 100,
				disable_bulk: null,
				max_results: 100000,
				max_unknown_oids_per_row: null,
				oids: [
					{
						oid: 'OSPF-MIB::ospfIfIpAddress',
						chain_strategy: { strategy: 'value' },
						chain: [
							{
								oid: 'IP-MIB::ipAdEntIfIndex',
								chain_strategy: {
									strategy: 'oid_position',
									config: { start: '1', end: '4' }
								},
								chain: [
									{
										oid: 'IF-MIB::ifDescr',
										chain_strategy: { strategy: 'value' },
										chain: []
									}
								]
							}
						]
					},
					{
						oid: 'OSPF-MIB::ospfIfAreaId',
						chain_strategy: { strategy: 'value' },
						chain: []
					}
				],
				poll_worker_count: 2,
				request_retries: 2,
				request_timeout: 5000,
				table_format: true,
				use_mib: true
			}
		}

		const { wrapper, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: listRow,
			setupStore: (s) => {
				s.fetchItemById = vi.fn().mockImplementation(async () => {
					s.currentItem = detailItem as any
					return detailItem
				})
			},
			stubs: {
				UiIcon: true,
				UiButton: { template: '<button type="button"><slot/></button>' },
				AppInputText: AppInputTextLabelMock
			}
		})

		const oidInputs = wrapper
			.findAllComponents(AppInputTextLabelMock)
			.filter((c) => c.props('label') === 'OID')
			.map((c) => c.props('modelValue'))

		expect(oidInputs).toEqual([
			'OSPF-MIB::ospfIfIpAddress',
			'IP-MIB::ipAdEntIfIndex',
			'IF-MIB::ifDescr',
			'OSPF-MIB::ospfIfAreaId'
		])

		const html = wrapper.html()
		const firstOidIdx = html.indexOf('OSPF-MIB::ospfIfIpAddress')
		const firstChainItemsIdx = html.indexOf('Chain Items')
		expect(firstOidIdx).toBeGreaterThan(-1)
		expect(firstChainItemsIdx).toBeGreaterThan(firstOidIdx)

		const dynamicForm = wrapper.findComponent(DynamicZodForm)
		;(dynamicForm.vm as any).validateAndSubmit()
		await flushPromises()

		expect(store.updateItemHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.config.type).toBe('snmp_walk')
		expect(submitted.payload.config.config.oids).toHaveLength(2)
		expect(submitted.payload.config.config.oids[0].chain[0].oid).toBe('IP-MIB::ipAdEntIfIndex')
		expect(submitted.payload.config.config.oids[0].chain[0].chain_strategy).toEqual({
			strategy: 'oid_position',
			config: { start: 1, end: 4 }
		})
		expect(submitted.payload.config.config.oids[0].chain[0].chain[0].oid).toBe(
			'IF-MIB::ifDescr'
		)
	})

	it('should resolve lazy child fields when adding a chain item to an initially empty chain array', async () => {
		const { wrapper } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: {
				item_id: '01a20fa4-14a0-718f-a79b-b808e2b34b6e',
				host_id: '01a20fa4-149a-7767-af26-db6c062110b6',
				endpoint_id: '01a20fa4-149d-7089-add7-1aba6547b8d3',
				type: 'snmp_walk',
				flags: 0,
				adm_status: 1,
				name: 'ifTable',
				schedule: 'never',
				timeout_ms: 1200000,
				labels: {},
				config: {
					oids: [
						{
							oid: 'IF-MIB::ifIndex',
							chain_strategy: { strategy: 'value' },
							chain: []
						}
					],
					table_format: true,
					use_mib: true
				}
			},
			stubs: {
				UiIcon: true,
				UiButton: { template: '<button type="button"><slot/></button>' },
				AppInputText: AppInputTextLabelMock
			}
		})

		const initialOids = wrapper
			.findAllComponents(AppInputTextLabelMock)
			.filter((c) => c.props('label') === 'OID')
		expect(initialOids).toHaveLength(1)

		const addChainBtn = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Add Chain Items'))
		expect(addChainBtn).toBeDefined()

		await addChainBtn!.trigger('click')
		await flushPromises()

		const updatedOids = wrapper
			.findAllComponents(AppInputTextLabelMock)
			.filter((c) => c.props('label') === 'OID')
		expect(updatedOids).toHaveLength(2)
	})

	it('should strip stale collector module fields via ItemConfig allowlist in transformFormData', async () => {
		const { vm } = await mountItemForm()

		const dummyTransformed = vm.transformFormData({
			...vm.form,
			config: {
				type: 'dummy',
				config: {
					count: 2,
					payload: { row: { severity: 'info', attrs: [] } },
					oid: '1.3.6.1.2.1.1.1.0',
					interval: 200,
					ip_version: 'v4',
					payload_size: 56,
					expect_every: 60,
					unforwarded: 'drop',
					match_strategy: { method: 'none' }
				}
			}
		})
		expect(Object.keys(dummyTransformed.config.config).sort()).toEqual(['count', 'payload'])
		expect(dummyTransformed.config.config.count).toBe(2)

		const snmpTransformed = vm.transformFormData({
			...vm.form,
			config: {
				type: 'snmp',
				config: {
					oid: '1.3.6.1.2.1.1.1.0',
					use_mib: true,
					interval: 200,
					ip_version: 'v4',
					payload_size: 56,
					expect_every: 60,
					unforwarded: 'process',
					payload: { row: {} }
				}
			}
		})
		expect(snmpTransformed.config.config).toEqual({
			oid: '1.3.6.1.2.1.1.1.0',
			use_mib: true
		})

		const icmpTransformed = vm.transformFormData({
			...vm.form,
			config: {
				type: 'icmp',
				config: {
					count: '4',
					interval: '250',
					ip_version: 'v6',
					payload_size: '64',
					oid: '1.3.6.1.2.1.1.1.0',
					expect_every: 30,
					payload: { row: {} }
				}
			}
		})
		expect(icmpTransformed.config.config).toEqual({
			count: 4,
			interval: 250,
			ip_version: 'v6',
			payload_size: 64
		})

		const listenerTransformed = vm.transformFormData({
			...vm.form,
			config: {
				type: 'listener',
				config: {
					expect_every: '120',
					unforwarded: 'passthrough',
					match_strategy: { method: 'none' },
					oid: '1.3.6.1.2.1.1.1.0',
					interval: 200,
					payload_size: 56
				}
			}
		})
		expect(listenerTransformed.config.config).toEqual({
			expect_every: 120,
			unforwarded: 'passthrough',
			match_strategy: { method: 'none' }
		})
	})

	it('should show "Reset to default" on Host item with retry override and reset retry to null on click', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createHostItem({
				item_id: 'host-retry-reset-1',
				name: 'Host Retry Reset Item',
				retry: {
					max_retries: 5,
					initial_interval: 10000,
					max_interval: 60000,
					multiplier: 2,
					jitter: 0.1,
					clamp_to_schedule: true
				}
			})
		})

		const resetBtn = wrapper.find('[data-testid="union-reset-btn"]')
		expect(resetBtn.exists()).toBe(true)
		expect(resetBtn.text()).toBe('Reset to default')

		await resetBtn.trigger('click')
		await flushPromises()

		expect(vm.form.retry).toBeNull()
		expect(wrapper.find('[data-testid="union-reset-btn"]').exists()).toBe(false)

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemHost).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toBeNull()
	})

	it('should show "Reset to inherited" on Applied Template with retry override and reset retry to null on click', async () => {
		const { wrapper, vm, store, submitted } = await mountItemForm({
			mode: FormMode.UPDATE,
			currentItem: createAppliedTemplateItem({
				item_id: 'applied-retry-reset-1',
				resolved_name: 'Applied Retry Reset Item',
				retry: {
					max_retries: 4,
					initial_interval: 15000,
					max_interval: 45000,
					multiplier: 2,
					jitter: 0.1,
					clamp_to_schedule: true
				},
				resolved_retry: {
					max_retries: 3,
					initial_interval: 5000,
					max_interval: 30000,
					multiplier: 1.5,
					jitter: 0.2,
					clamp_to_schedule: false
				}
			})
		})

		const resetBtn = wrapper.find('[data-testid="union-reset-btn"]')
		expect(resetBtn.exists()).toBe(true)
		expect(resetBtn.text()).toBe('Reset to inherited')

		await resetBtn.trigger('click')
		await flushPromises()

		expect(vm.form.retry).toBeNull()
		expect(wrapper.find('[data-testid="union-reset-btn"]').exists()).toBe(false)

		const retryUnion = wrapper
			.findAllComponents(UnionControl)
			.find((c) => c.props('path') === 'retry')
		retryUnion!.findComponent({ name: 'Checkbox' }).vm.$emit('update:checked', true)
		await flushPromises()

		const clampSwitch = wrapper
			.findAllComponents(SwitchControl)
			.find((c) => c.props('path') === 'retry.clamp_to_schedule')
		expect(clampSwitch!.text()).toContain('Active')

		await wrapper.find('[data-testid="union-reset-btn"]').trigger('click')
		await flushPromises()

		await vm.triggerSubmit()
		await flushPromises()

		expect(store.updateItemApliedTemplate).toHaveBeenCalledTimes(1)
		expect(submitted.payload.retry).toBeNull()
	})
})
