// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ProcessorForm from '@/components/configuration/processor/Form.vue'
import AppInputAttributeFilter from '@/components/app/input/AttributeFilter.vue'
import { useProcessorStore } from '@/stores/processors.store'
import { FormMode } from '@@/shared/types/app.type'
import { introspectZodSchema } from '@/app/services/forms/zod-introspector'
import { AutoFormAdapter } from '@/app/services/forms/auto-adapter'
import {
	AddAttributes,
	CreateProcessorRequest,
	MaskAttributes
} from '@@/shared/generated/patrolliAPI.schemas.type'
import { processorHints } from '@/app/services/forms/ui-hints/processor.hints'

describe('Processor DynamicZodForm Integration', () => {
	const commonStubs = {
		'b-card': {
			template: '<div><slot name="header"/><slot/><slot name="footer"/></div>'
		},
		'b-icon': true,
		'b-heading': true,
		'b-flex': { template: '<div><slot/></div>' },
		'b-flex-item': { template: '<div><slot/></div>' },
		'b-button': {
			template: '<button type="button"><slot/></button>'
		},
		AppInputCluster: true,
		AppInputItem: true,
		AppInputProcessor: true,
		AppInputText: true
	}

	it('should render ProcessorForm with DynamicZodForm in ADD mode', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.ADD

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.form.adm_status).toBe(1)
		expect(vm.form.config.module).toBe('null')
		expect(wrapper.findComponent({ name: 'DynamicZodForm' }).exists()).toBe(true)
	})

	it('should render ProcessorForm with drop_attributes module in UPDATE mode and submit successfully', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.UPDATE
		store.currentProcessor = {
			processor_id: 'proc-test-1',
			name: 'Drop Meta Attributes',
			adm_status: 1,
			cluster_name: 'Test-Cluster',
			cluster_url: 'http://test-cluster:8080',
			input_items: ['item-uuid-1'],
			input_processors: ['pipe-uuid-1'],
			config: {
				module: 'drop_attributes',
				config: {
					keys: {
						record: ['debug.info']
					}
				}
			}
		} as any

		let submittedPayload: any = null
		store.updateProcessor = vi.fn().mockImplementation((id, payload, clusters) => {
			submittedPayload = { id, payload, clusters }
			return Promise.resolve({ success: true })
		})

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.form.name).toBe('Drop Meta Attributes')
		expect(vm.form.input_items).toEqual(['item-uuid-1'])
		expect(vm.form.input_processors).toEqual(['pipe-uuid-1'])
		expect(vm.form.config.module).toBe('drop_attributes')
		expect(vm.form.config.config.keys).toEqual({ record: ['debug.info'] })

		// Trigger handleFormSubmit
		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateProcessor).toHaveBeenCalled()
		expect(submittedPayload.id).toBe('proc-test-1')
		expect(submittedPayload.payload.name).toBe('Drop Meta Attributes')
		expect(submittedPayload.payload.config.module).toBe('drop_attributes')
		expect(submittedPayload.payload.config.config.keys).toEqual({ record: ['debug.info'] })
	})

	it('should render ProcessorForm with attribute_filter module in UPDATE mode', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.UPDATE
		store.currentProcessor = {
			processor_id: 'proc-test-2',
			name: 'Filter Prod Records',
			adm_status: 1,
			config: {
				module: 'attribute_filter',
				config: {
					match: {
						key: 'env',
						key_is_regex: false,
						op: '=',
						table: 'record',
						value: { string: 'prod' }
					}
				}
			}
		} as any

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})

		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.form.config.module).toBe('attribute_filter')
		// Check that AttributeFilterControl is rendered
		const filterComp = wrapper.findComponent({ name: 'AttributeFilterControl' })
		expect(filterComp.exists()).toBe(true)
	})

	it('should validate add_attributes with default overwrite: false and preserve overwrite: true when enabled', () => {
		const draft = AutoFormAdapter.toDraft(AddAttributes, null, processorHints)
		expect(draft.overwrite).toBe(false)

		const defaultResult = AutoFormAdapter.toRequest(
			CreateProcessorRequest,
			{
				name: 'Enrich Logs Processor',
				adm_status: 1,
				input_items: [],
				input_processors: [],
				config: {
					type: 'add_attributes',
					config: {
						kv_map: {
							record: { 'cluster.region': { type: 'str', value: 'ap-southeast-1' } }
						}
					}
				}
			},
			processorHints
		)
		expect(defaultResult.success).toBe(true)
		if (defaultResult.success) {
			expect((defaultResult.data.config as any).config.overwrite).toBe(false)
		}

		const trueResult = AutoFormAdapter.sanitizeAndValidate(
			AddAttributes,
			{
				overwrite: true,
				kv_map: { record: { 'service.name': { type: 'str', value: 'auth-service' } } }
			},
			processorHints
		)
		expect(trueResult.isValid).toBe(true)
		expect(trueResult.data?.overwrite).toBe(true)
	})

	async function mountTransformForm(
		opl: string,
		updateImpl?: (id: any, payload: any, clusters: any) => Promise<any>
	) {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.UPDATE
		store.currentProcessor = {
			processor_id: 'proc-test-opl',
			name: 'Transform OPL',
			adm_status: 1,
			config: {
				module: 'transform',
				config: { opl }
			}
		} as any

		store.updateProcessor = updateImpl ? vi.fn().mockImplementation(updateImpl) : vi.fn()

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: {
					...commonStubs,
					AppInputCode: {
						props: ['modelValue', 'language', 'label', 'required', 'error'],
						template:
							'<div class="stub-input-code" :data-val="modelValue">{{ modelValue }}</div>'
					}
				}
			}
		})

		await flushPromises()
		return { wrapper, store, vm: wrapper.vm as any }
	}

	it('should render ProcessorForm with transform (OPL) module in UPDATE mode and submit successfully', async () => {
		let submittedPayload: any = null
		const { store, vm } = await mountTransformForm(
			'metrics | where name == "http_requests_total" | set attributes["environment"] = "production"',
			(id, payload, clusters) => {
				submittedPayload = { id, payload, clusters }
				return Promise.resolve({ success: true })
			}
		)

		expect(vm.form.config.module).toBe('transform')
		expect(vm.form.config.config.opl).toContain('http_requests_total')

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateProcessor).toHaveBeenCalled()
		expect(submittedPayload.payload.config.config.opl).toBe(
			'metrics | where name == "http_requests_total" | set attributes["environment"] = "production"'
		)
	})

	it('should block transform processor submit if OPL code is empty or whitespace-only', async () => {
		const { store, vm } = await mountTransformForm('   \n\t  ')

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateProcessor).not.toHaveBeenCalled()
		expect(vm.dynamicFormRef.issues['config.config.opl']).toBe('OPL Program is required')

		const zodCheck = vm.dynamicFormRef.validate()
		expect(zodCheck.success).toBe(false)
	})

	it('should allow non-empty transform OPL submit without client-side syntax validation', async () => {
		let submittedPayload: any = null
		const { store, vm } = await mountTransformForm('logs | where', (id, payload, clusters) => {
			submittedPayload = { id, payload, clusters }
			return Promise.resolve({ success: true })
		})

		await vm.handleFormSubmit(vm.form)
		await flushPromises()

		expect(store.updateProcessor).toHaveBeenCalled()
		expect(submittedPayload.payload.config.config.opl).toBe('logs | where')
	})

	it('should switch to attribute_lookup in ADD mode without triggering recursive updates', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.ADD
		store.hideInputItemsAndProcessors = true

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				components: {
					AppInputAttributeFilter
				},
				stubs: {
					...commonStubs,
					UiIcon: true,
					UiButton: { template: '<button type="button"><slot/></button>' },
					UiSwitch: true,
					UiInput: true,
					UiCheckbox: true
				}
			}
		})

		await flushPromises()
		const dynForm = wrapper.findComponent({ name: 'DynamicZodForm' })
		const union = wrapper.findComponent({ name: 'UnionControl' })

		;(union.vm as any).onBranchChange('attribute_lookup')
		await flushPromises()

		const emitted = dynForm.emitted('update:modelValue') || []
		expect(emitted.length).toBeGreaterThan(0)
		expect(emitted.length).toBeLessThan(10)

		const vm = wrapper.vm as any
		expect(vm.form.config.type).toBe('attribute_lookup')
		expect(vm.form.config.config.when).toEqual({
			match: {
				key: '',
				key_is_regex: false,
				op: '=',
				table: 'record',
				value: { string: '' }
			}
		})
	})

	it('should switch to attribute_filter in ADD mode and update match fields immutably without recursive updates', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.ADD
		store.hideInputItemsAndProcessors = true

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				components: {
					AppInputAttributeFilter
				},
				stubs: {
					...commonStubs,
					UiIcon: true,
					UiButton: { template: '<button type="button"><slot/></button>' },
					UiSwitch: {
						name: 'UiSwitch',
						props: ['checked', 'disabled'],
						emits: ['update:checked'],
						template:
							'<input data-testid="attr-switch" type="checkbox" :checked="checked" @change="$emit(\'update:checked\', $event.target.checked)" />'
					},
					AppInputText: {
						name: 'AppInputText',
						props: ['modelValue', 'label', 'placeholder', 'type', 'disabled'],
						emits: ['update:modelValue'],
						template:
							'<input :data-testid="`attr-text-${label}`" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
					},
					AppInputSelect: {
						name: 'AppInputSelect',
						props: ['modelValue', 'label', 'options', 'disabled'],
						emits: ['update:modelValue'],
						template:
							'<select :data-testid="`attr-select-${label}`" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="opt in options" :key="opt.value" :value="opt.value">{{ opt.label }}</option></select>'
					},
					UiInput: true,
					UiCheckbox: true
				}
			}
		})

		await flushPromises()
		const dynForm = wrapper.findComponent({ name: 'DynamicZodForm' })
		const union = wrapper.findComponent({ name: 'UnionControl' })

		;(union.vm as any).onBranchChange('attribute_filter')
		await flushPromises()

		const emittedAfterSwitch = dynForm.emitted('update:modelValue') || []
		expect(emittedAfterSwitch.length).toBeLessThan(10)

		const attrFilter = wrapper.findComponent(AppInputAttributeFilter)
		expect(attrFilter.exists()).toBe(true)

		await attrFilter.find('[data-testid="attr-text-Key"]').setValue('service.name')
		await flushPromises()
		await attrFilter.find('[data-testid="attr-switch"]').setValue(true)
		await flushPromises()
		await attrFilter.find('[data-testid="attr-select-Operator"]').setValue('=~')
		await flushPromises()
		await attrFilter.find('[data-testid="attr-select-Table"]').setValue('resource')
		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.form.config.config).toEqual({
			match: {
				key: 'service.name',
				key_is_regex: true,
				op: '=~',
				table: 'resource',
				value: { string: '' }
			}
		})

		const emitsBeforeAnd = (attrFilter.emitted('update:modelValue') || []).length
		await attrFilter.find('[data-testid="attr-select-Condition"]').setValue('and')
		await flushPromises()

		expect((attrFilter.emitted('update:modelValue') || []).length).toBe(emitsBeforeAnd + 1)
		expect(vm.form.config.config).toEqual({
			and: [
				{
					match: {
						key: '',
						key_is_regex: false,
						op: '=',
						table: 'record',
						value: { string: '' }
					}
				}
			]
		})

		const emitsBeforeOr = (attrFilter.emitted('update:modelValue') || []).length
		await attrFilter.find('[data-testid="attr-select-Condition"]').setValue('or')
		await flushPromises()

		expect((attrFilter.emitted('update:modelValue') || []).length).toBe(emitsBeforeOr + 1)
		expect(vm.form.config.config).toEqual({
			or: [
				{
					match: {
						key: '',
						key_is_regex: false,
						op: '=',
						table: 'record',
						value: { string: '' }
					}
				}
			]
		})
	})

	it('should introspect MaskAttributes as array-object with distributed union and primitive-union mask_with', () => {
		const fields = introspectZodSchema(CreateProcessorRequest, [], processorHints)
		const configField = fields.find((f) => f.name === 'config')
		const maskConfigDesc = configField?.unionBranches?.mask_attributes?.find(
			(f) => f.name === 'config'
		)
		const masksField = maskConfigDesc?.children?.find((f) => f.name === 'masks')

		expect(masksField?.widget).toBe('array-object')
		expect(masksField?.elementDescriptor?.widget).toBe('discriminated-union')
		expect(masksField?.elementDescriptor?.unionDiscriminator).toBe('operation')
		expect(masksField?.elementDescriptor?.unionPreserveKeys).toEqual(
			expect.arrayContaining(['table', 'attribute_key', 'preserve_length', 'length'])
		)

		const fullBranch = masksField?.elementDescriptor?.unionBranches?.full || []
		const partialBranch = masksField?.elementDescriptor?.unionBranches?.partial || []
		const fullMaskWith = fullBranch.find((f) => f.name === 'mask_with')
		const partialMaskWith = partialBranch.find((f) => f.name === 'mask_with')
		const partialRegex = partialBranch.find((f) => f.name === 'value_regex')

		expect(fullMaskWith?.widget).toBe('primitive-union')
		expect(fullMaskWith?.primitiveUnionTypes).toEqual(['string', 'number', 'null'])
		expect(partialMaskWith?.widget).toBe('text')
		expect(partialRegex?.widget).toBe('text')

		// Direct MaskAttributes introspection also works
		const directFields = introspectZodSchema(MaskAttributes)
		expect(directFields[0]?.widget).toBe('array-object')
		expect(directFields[0]?.elementDescriptor?.unionDiscriminator).toBe('operation')
	})

	it('should sanitize MaskAttributes typed mask_with values and strip value_regex on full operation', () => {
		for (const maskWith of ['*', '', 'null', 0, 2.5, null]) {
			const res = AutoFormAdapter.toRequest(
				CreateProcessorRequest,
				{
					adm_status: 1,
					name: 'mask-proc',
					config: {
						type: 'mask_attributes',
						config: {
							masks: [
								{
									operation: 'full',
									table: 'record',
									attribute_key: 'email',
									mask_with: maskWith,
									value_regex: 'stale-regex',
									preserve_length: false
								}
							]
						}
					}
				},
				processorHints
			)
			expect(res.success).toBe(true)
			const rule = (res.data?.config as any)?.config?.masks?.[0]
			expect(rule?.operation).toBe('full')
			expect(rule?.mask_with).toBe(maskWith)
			expect(rule?.value_regex).toBeUndefined()
		}

		const partialRes = AutoFormAdapter.toRequest(
			CreateProcessorRequest,
			{
				adm_status: 1,
				name: 'mask-partial',
				config: {
					type: 'mask_attributes',
					config: {
						masks: [
							{
								operation: 'partial',
								table: 'scope',
								attribute_key: 'token',
								value_regex: 'secret=([^&]+)',
								mask_with: '*',
								preserve_length: true,
								length: 4
							}
						]
					}
				}
			},
			processorHints
		)
		expect(partialRes.success).toBe(true)
		expect((partialRes.data?.config as any)?.config?.masks?.[0]).toEqual({
			operation: 'partial',
			table: 'scope',
			attribute_key: 'token',
			value_regex: 'secret=([^&]+)',
			mask_with: '*',
			preserve_length: true,
			length: 4
		})
	})

	it('should support mask_attributes in ADD mode, preserve common fields across operation switch, toggle length visibility, and validate rules', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.ADD
		store.hideInputItemsAndProcessors = true
		const createSpy = vi.fn().mockResolvedValue({ success: true })
		store.createProcessor = createSpy

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: {
					...commonStubs,
					UiIcon: true,
					UiButton: { template: '<button type="button"><slot/></button>' },
					UiSwitch: {
						name: 'UiSwitch',
						props: ['checked', 'disabled'],
						emits: ['update:checked'],
						template:
							'<input type="checkbox" :checked="checked" @change="$emit(\'update:checked\', $event.target.checked)" />'
					},
					UiInput: true,
					UiCheckbox: true
				}
			}
		})

		await flushPromises()
		const dynForm = wrapper.findComponent({ name: 'DynamicZodForm' })
		const union = wrapper.findComponent({ name: 'UnionControl' })

		;(union.vm as any).onBranchChange('mask_attributes')
		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.form.config.type).toBe('mask_attributes')

		// Add a mask rule via ArrayControl
		const arrayControl = wrapper.findComponent({ name: 'ArrayControl' })
		expect(arrayControl.exists()).toBe(true)
		;(arrayControl.vm as any).addObjectItem()
		await flushPromises()

		expect(vm.form.config.config.masks).toHaveLength(1)
		expect(vm.form.config.config.masks[0]).toMatchObject({
			operation: 'full',
			table: 'record',
			mask_with: '*',
			preserve_length: false
		})

		// Length field should be hidden when preserve_length is false
		expect(wrapper.text()).not.toContain('Omit to mask entire match')

		// Set attribute_key and enable preserve_length
		vm.form.name = 'mask-pii'
		vm.form.config.config.masks[0].attribute_key = 'user.email'
		vm.form.config.config.masks[0].preserve_length = true
		await flushPromises()

		// Switch operation from full -> partial via the inner UnionControl
		const unions = wrapper.findAllComponents({ name: 'UnionControl' })
		const ruleUnion = unions[1]
		expect(ruleUnion).toBeTruthy()
		;(ruleUnion.vm as any).onBranchChange('partial')
		await flushPromises()

		expect(vm.form.config.config.masks[0].operation).toBe('partial')
		expect(vm.form.config.config.masks[0].table).toBe('record')
		expect(vm.form.config.config.masks[0].attribute_key).toBe('user.email')
		expect(vm.form.config.config.masks[0].preserve_length).toBe(true)

		// Validation: multi-char mask_with with preserve_length=true and empty value_regex should fail
		vm.form.config.config.masks[0].mask_with = '***'
		vm.form.config.config.masks[0].value_regex = ''
		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(createSpy).not.toHaveBeenCalled()
		expect((dynForm.vm as any).issues['config.config.masks.0.mask_with']).toBeTruthy()
		expect((dynForm.vm as any).issues['config.config.masks.0.value_regex']).toBeTruthy()

		// Fix rule and add a duplicate (table, attribute_key) -> should fail duplicate check
		vm.form.config.config.masks[0].mask_with = '*'
		vm.form.config.config.masks[0].value_regex = '([^@]+)'
		;(arrayControl.vm as any).addObjectItem()
		await flushPromises()
		vm.form.config.config.masks[1].attribute_key = 'user.email'
		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(createSpy).not.toHaveBeenCalled()
		expect((dynForm.vm as any).issues['config.config.masks.1.attribute_key']).toContain(
			'Duplicate'
		)

		// Fix duplicate and submit -> should succeed
		vm.form.config.config.masks[1].attribute_key = 'user.phone'
		vm.form.config.config.masks[1].mask_with = null
		await vm.handleFormSubmit(vm.form)
		await flushPromises()
		expect(createSpy).toHaveBeenCalledTimes(1)
	})

	it('should render mask_attributes in UPDATE mode with existing full and partial rules', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.UPDATE
		store.hideInputItemsAndProcessors = true
		store.currentProcessor = {
			processor_id: 'proc-mask-1',
			name: 'existing-mask',
			adm_status: 1,
			input_items: [],
			input_processors: [],
			config: {
				type: 'mask_attributes',
				module: 'mask_attributes',
				config: {
					masks: [
						{
							table: 'record',
							attribute_key: 'ssn',
							operation: 'full',
							mask_with: 0,
							preserve_length: false
						},
						{
							table: 'resource',
							attribute_key: 'api_key',
							operation: 'partial',
							value_regex: 'key_(.+)',
							mask_with: 'x',
							preserve_length: true,
							length: 6
						}
					]
				}
			}
		} as any

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: {
					...commonStubs,
					UiIcon: true,
					UiButton: { template: '<button type="button"><slot/></button>' },
					UiSwitch: true,
					UiInput: true,
					UiCheckbox: true
				}
			}
		})

		await flushPromises()
		const vm = wrapper.vm as any
		expect(vm.form.config.type).toBe('mask_attributes')
		expect(vm.form.config.config.masks).toHaveLength(2)
		expect(vm.form.config.config.masks[0].mask_with).toBe(0)
		expect(vm.form.config.config.masks[1].value_regex).toBe('key_(.+)')
		expect(vm.form.config.config.masks[1].length).toBe(6)
	})

	it('should strip stale length via transformFormData during full validateAndSubmit when preserve_length is false', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useProcessorStore()
		store.processorFormMode = FormMode.ADD
		store.hideInputItemsAndProcessors = true
		const createSpy = vi.fn().mockResolvedValue({ success: true })
		store.createProcessor = createSpy

		const wrapper = mount(ProcessorForm, {
			global: {
				plugins: [pinia],
				stubs: {
					...commonStubs,
					UiIcon: true,
					UiButton: { template: '<button type="button"><slot/></button>' },
					UiSwitch: true,
					UiInput: true,
					UiCheckbox: true
				}
			}
		})

		await flushPromises()
		const dynForm = wrapper.findComponent({ name: 'DynamicZodForm' })
		const union = wrapper.findComponent({ name: 'UnionControl' })
		;(union.vm as any).onBranchChange('mask_attributes')
		await flushPromises()

		const arrayControl = wrapper.findComponent({ name: 'ArrayControl' })
		;(arrayControl.vm as any).addObjectItem()
		await flushPromises()

		const vm = wrapper.vm as any
		vm.form.name = 'mask-strip-length'
		vm.form.config.config.masks[0].attribute_key = 'user.email'
		vm.form.config.config.masks[0].preserve_length = false
		vm.form.config.config.masks[0].length = 6
		await flushPromises()

		await (dynForm.vm as any).validateAndSubmit()
		await flushPromises()

		expect(createSpy).toHaveBeenCalledTimes(1)
		const submittedPayload = createSpy.mock.calls[0]?.[0]
		expect(submittedPayload?.config?.config?.masks?.[0]?.length).toBeUndefined()
		expect(submittedPayload?.config?.config?.masks?.[0]?.preserve_length).toBe(false)
	})
})
