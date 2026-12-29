// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import '@/prototypes/string.prototype'
import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/app/services/http.service', () => ({
	httpService: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }
}))

import { formatClusterOptions } from '@/app/api/clusters.api'
import { httpService } from '@/app/services/http.service'
import { introspectZodSchema } from '@/app/services/forms/zod-introspector'
import Record from '@/components/app/input/Record.vue'
import LookupTableForm from '@/components/configuration/lookup-table/Form.vue'
import ModalForm from '@/components/configuration/lookup-table/ModalForm.vue'
import LookupTablePage from '@/pages/configuration/lookup-table/index.vue'
import { useAppStore } from '@/stores/app.store'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { FormMode } from '@@/shared/types/app.type'
import type { ILookupTable } from '@@/shared/types/lookup-table.type'
import { z } from 'zod'

const cluster1 = '/patrolli-cluster-01'
const cluster2 = '/patrolli-cluster-02'
const listenerId = '0199a0e1-dead-7eef-8afe-000000000000'

const processorSource = { type: 'processor' as const, columns: [{ name: 'ip', value_type: 'ip' }] }
const hashKey = { type: 'hash' as const, key_columns: ['ip'] }

const fileTable = {
	lookup_table_id: 'lt-1',
	name: 'Sites',
	adm_status: 0,
	labels: { env: 'prod' },
	source: {
		type: 'file',
		paths: ['/data/sites.tsv'],
		compression: 'gzip',
		location: { type: 'file_system' },
		reload_interval: 30,
		format: {
			type: 'csv',
			delimiter: '\t',
			quote: '"',
			escape: null,
			has_headers: true,
			headers: [],
			null_values: [''],
			type_cast: { site: 'integer' }
		}
	},
	key: { type: 'hash', key_columns: ['site'] },
	last_updated: '2026-12-28T00:00:00Z',
	cluster_url: cluster2,
	cluster_name: 'patrolli-cluster-02'
} as ILookupTable

const bgpTable = {
	...fileTable,
	source: { type: 'bgp', listener: listenerId, max_rows: 4000000 },
	key: { type: 'prefix', prefix_column: 'prefix', partition_columns: ['router', 'vrf'] }
} as ILookupTable

const button = { template: '<button type="button"><slot /></button>' }
const input = {
	props: ['modelValue'],
	emits: ['update:modelValue'],
	template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`
}

describe('Lookup table form', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = createPinia()
		setActivePinia(pinia)
		vi.resetAllMocks()
		useAppStore().availableClusters = formatClusterOptions([
			{ name: 'patrolli-cluster-01', value: cluster1 },
			{ name: 'patrolli-cluster-02', value: cluster2 }
		])
		useAppStore().activeClusterURL = cluster1
		vi.mocked(httpService.post).mockResolvedValue({ success: true })
		vi.mocked(httpService.put).mockResolvedValue({ success: true })
	})

	const mountForm = async (
		mode = FormMode.ADD,
		table: ILookupTable | null = null,
		stubs: { [name: string]: any } = {}
	) => {
		const store = useLookupTableStore()
		store.toggleLookupTableModalForm(true, mode, table)
		const wrapper = mount(LookupTableForm, {
			global: {
				plugins: [pinia],
				stubs: {
					UiButton: button,
					UiIcon: true,
					UiSwitch: true,
					UiDialogTitle: { template: '<h2><slot /></h2>' },
					AppInputCluster: true,
					AppInputListener: true,
					AppInputSelect: true,
					AppInputText: true,
					AppInputLabel: true,
					AppInputRecord: true,
					...stubs
				}
			}
		})
		await flushPromises()
		const vm = wrapper.vm as any
		return {
			store,
			wrapper,
			vm,
			fill: async (values: Record<string, unknown>) => {
				vm.form = { ...vm.form, ...values }
				await flushPromises()
			},
			// Changes the source type the way the dropdown does
			selectSource: async (type: string) => {
				wrapper
					.findAllComponents({ name: 'AppInputSelect' })
					.find((select) => select.props('label') === 'Source Type')!
					.vm.$emit('update:modelValue', type)
				await flushPromises()
			},
			save: async () => {
				await wrapper
					.findAll('button')
					.find((el) => el.text().startsWith('Save'))!
					.trigger('click')
				await flushPromises()
			}
		}
	}

	const issues = (wrapper: Awaited<ReturnType<typeof mountForm>>['wrapper']) =>
		(wrapper.findComponent({ name: 'DynamicZodForm' }).vm as any).issues

	const lastPost = () => vi.mocked(httpService.post).mock.calls.at(-1)!

	it('creates a processor table and leaves optional limits to core', async () => {
		const { fill, save, store, wrapper } = await mountForm()
		expect(wrapper.text()).toContain('Create Lookup Table')

		await fill({ name: 'Routers', source: processorSource, key: hashKey })
		await save()

		expect(lastPost()[0]).toBe('/api/lookup-tables')
		expect(JSON.parse(JSON.stringify(lastPost()[1]))).toEqual({
			name: 'Routers',
			adm_status: 1,
			labels: {},
			source: processorSource,
			key: hashKey
		})
		expect(lastPost()[3]).toEqual([cluster1])
		expect(store.lookupTableModalShow).toBe(false)
	})

	it('creates a file table with the CSV defaults of core', async () => {
		const { vm, fill, save, selectSource } = await mountForm()
		await selectSource('file')

		await fill({
			name: 'Sites',
			source: { ...vm.form.source, paths: ['/data/sites.csv'] },
			key: { type: 'hash', key_columns: ['site'] }
		})
		await save()

		expect(JSON.parse(JSON.stringify(lastPost()[1].source))).toEqual({
			type: 'file',
			paths: ['/data/sites.csv'],
			compression: 'none',
			location: { type: 'file_system' },
			format: {
				type: 'csv',
				delimiter: ',',
				quote: '"',
				escape: null,
				has_headers: true,
				headers: [],
				null_values: [''],
				type_cast: {}
			}
		})
	})

	it('creates a BGP table without a key', async () => {
		const { vm, fill, save, selectSource, wrapper } = await mountForm()
		await selectSource('bgp')

		const listener = wrapper.findComponent({ name: 'AppInputListener' })
		expect(listener.props()).toMatchObject({ types: ['bgp'], clusterUrl: cluster1 })
		listener.vm.$emit('update:modelValue', listenerId)
		await flushPromises()
		await fill({ ...vm.form, name: 'Routes' })
		await save()

		const payload = JSON.parse(JSON.stringify(lastPost()[1]))
		expect(payload.source).toEqual({ type: 'bgp', listener: listenerId })
		expect(payload).not.toHaveProperty('key')
	})

	it('asks for a key again after switching back from BGP', async () => {
		const { selectSource, wrapper } = await mountForm()
		const labels = () =>
			wrapper.findAllComponents({ name: 'AppInputSelect' }).map((s) => s.props('label'))

		await selectSource('bgp')
		expect(labels()).not.toContain('Key Type')

		await selectSource('processor')
		expect(labels()).toContain('Key Type')
	})

	it('sends an unchanged table back exactly as it was', async () => {
		const { save, wrapper } = await mountForm(FormMode.UPDATE, fileTable)
		expect(wrapper.text()).toContain('Edit Lookup Table')

		await save()

		const [path, payload, , clusters] = vi.mocked(httpService.put).mock.calls[0]!
		const { name, adm_status, labels, source, key } = fileTable
		expect(path).toBe('/api/lookup-tables/lt-1')
		expect(payload).toEqual({ name, adm_status, labels, source, key })
		expect(clusters).toEqual([cluster2])
	})

	it('keeps an unusual delimiter selectable', async () => {
		const source = fileTable.source as any
		const { wrapper } = await mountForm(FormMode.UPDATE, {
			...fileTable,
			source: { ...source, format: { ...source.format, delimiter: '^' } }
		})

		const delimiter = wrapper
			.findAllComponents({ name: 'AppInputSelect' })
			.find((select) => select.props('label') === 'Delimiter')!
		expect(delimiter.props('modelValue')).toBe('^')
		expect(delimiter.props('options')).toContainEqual({ label: '^', value: '^' })
	})

	it('clones under a new name and asks for another BGP listener', async () => {
		const { save, vm, wrapper } = await mountForm(FormMode.CLONE, bgpTable)

		expect(vm.form.name).toBe('Sites - CLONE')
		expect(vm.form.source.listener).toBeUndefined()

		await save()
		expect(httpService.post).not.toHaveBeenCalled()
		expect(issues(wrapper)).toHaveProperty(['source.listener'])
	})

	it('drops the chosen listener when the cluster changes', async () => {
		const { selectSource, vm, wrapper } = await mountForm()
		await selectSource('bgp')
		wrapper
			.findComponent({ name: 'AppInputListener' })
			.vm.$emit('update:modelValue', listenerId)
		await flushPromises()
		expect(vm.form.source.listener).toBe(listenerId)

		wrapper.findComponent({ name: 'AppInputCluster' }).vm.$emit('update:modelValue', cluster2)
		await flushPromises()

		const listener = wrapper.findComponent({ name: 'AppInputListener' })
		expect(listener.props('modelValue')).toBeUndefined()
		expect(listener.props('clusterUrl')).toBe(cluster2)
	})

	it('does not send an incomplete form', async () => {
		const { save, wrapper } = await mountForm()

		await save()

		expect(httpService.post).not.toHaveBeenCalled()
		expect(Object.keys(issues(wrapper))).toEqual(
			expect.arrayContaining(['name', 'source.columns.0.name'])
		)
	})

	it('stays open with its values when core rejects the table', async () => {
		vi.mocked(httpService.post).mockRejectedValueOnce({
			status: 409,
			data: { error: { detail: 'A BGP listener can only feed one lookup table' } }
		})
		const { fill, save, store, vm } = await mountForm()
		await fill({ name: 'Routers', source: processorSource, key: hashKey })

		await save()

		expect(store.lookupTableModalShow).toBe(true)
		expect(vm.form.name).toBe('Routers')
	})

	it('does not close another form when a save finishes late', async () => {
		let finishSave!: (value: unknown) => void
		vi.mocked(httpService.put).mockImplementationOnce(
			() => new Promise((resolve) => (finishSave = resolve))
		)
		const { save, store, wrapper } = await mountForm(FormMode.UPDATE, fileTable)
		await save()
		wrapper.unmount()
		store.toggleLookupTableModalForm(true, FormMode.UPDATE, bgpTable)

		finishSave({ success: true })
		await flushPromises()

		expect(store.lookupTableModalShow).toBe(true)
		expect(store.currentLookupTable).toEqual(bgpTable)
	})

	it('cannot be dismissed while saving', async () => {
		const store = useLookupTableStore()
		store.toggleLookupTableModalForm(true)
		const dialog = { name: 'UiDialog', emits: ['update:open'], template: '<div><slot /></div>' }
		const content = {
			name: 'UiDialogContent',
			emits: ['escapeKeyDown', 'pointerDownOutside', 'interactOutside'],
			template: '<div><slot /></div>'
		}
		const wrapper = mount(ModalForm, {
			global: {
				plugins: [pinia],
				stubs: { UiDialog: dialog, UiDialogContent: content, LookupTableForm: true }
			}
		})
		const pressEscape = () => {
			const event = new Event('keydown', { cancelable: true })
			wrapper.findComponent({ name: 'UiDialogContent' }).vm.$emit('escapeKeyDown', event)
			return event
		}
		const requestClose = () =>
			wrapper.findComponent({ name: 'UiDialog' }).vm.$emit('update:open', false)

		store.loading.form = true
		requestClose()
		expect(pressEscape().defaultPrevented).toBe(true)
		expect(store.lookupTableModalShow).toBe(true)

		store.loading.form = false
		expect(pressEscape().defaultPrevented).toBe(false)
		requestClose()
		expect(store.lookupTableModalShow).toBe(false)
	})

	it('closes the form when leaving the page', () => {
		vi.stubGlobal('definePageMeta', vi.fn())
		const store = useLookupTableStore()
		const wrapper = shallowMount(LookupTablePage, { global: { plugins: [pinia] } })
		store.toggleLookupTableModalForm(true, FormMode.UPDATE, fileTable)

		wrapper.unmount()
		vi.unstubAllGlobals()

		expect(store.lookupTableModalShow).toBe(false)
		expect(store.lookupTableFormMode).toBe(FormMode.ADD)
		expect(store.currentLookupTable).toBeNull()
	})

	it('offers the column types of core as a dropdown', async () => {
		const { save, wrapper } = await mountForm(FormMode.UPDATE, fileTable, {
			AppInputRecord: false,
			UiInput: input
		})
		const record = wrapper.findComponent(Record)
		const selects = () => record.findAllComponents({ name: 'AppInputSelect' })

		expect(selects()[0]!.props('modelValue')).toBe('integer')
		expect(
			selects()[0]!
				.props('options')
				.map((o: any) => o.value)
		).toEqual(['bool', 'double', 'integer', 'string', 'ip'])

		await record
			.findAll('button')
			.find((el) => el.text().includes('Add Column Types'))!
			.trigger('click')
		const newKey = record.findAll('input').at(-1)!
		expect(newKey.attributes('placeholder')).toBe('Column name')
		expect(selects()[1]!.props('modelValue')).toBe('string')

		await newKey.setValue('address')
		selects()[1]!.vm.$emit('update:modelValue', 'ip')
		await flushPromises()
		await save()

		const payload = vi.mocked(httpService.put).mock.calls[0]![1] as any
		expect(payload.source.format.type_cast).toEqual({ site: 'integer', address: 'ip' })
	})

	it('keeps free text for records without a fixed list of values', () => {
		const [descriptor] = introspectZodSchema(
			z.object({ tags: z.record(z.string(), z.string()) })
		)
		const wrapper = mount(Record, {
			props: { descriptor: descriptor!, modelValue: { env: 'prod' } },
			global: { stubs: { UiInput: input, UiButton: button, UiIcon: true } }
		})

		expect(wrapper.findAll('input').map((el) => el.attributes('placeholder'))).toEqual([
			'Key',
			'Value'
		])
		expect(wrapper.findComponent({ name: 'AppInputSelect' }).exists()).toBe(false)
	})
})
