// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { createPinia } from 'pinia'
import '@/prototypes/string.prototype'
import {
	globalStubs,
	mockReplace,
	mockRoute,
	resetConfigurationFilterTestContext
} from './helpers/configuration-filters.setup'

const { confirmMock } = vi.hoisted(() => ({
	confirmMock: vi.fn()
}))

vi.stubGlobal('definePageMeta', vi.fn())

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({ push: vi.fn(), replace: mockReplace })
}))

vi.mock('@/composables/useConfirm', () => ({
	useConfirm: () => ({ confirm: confirmMock, setConfirmLoadingText: vi.fn() })
}))

vi.mock('@/app/services/http.service', () => ({
	httpService: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }
}))

import { httpService } from '@/app/services/http.service'
import LookupTableDetail from '@/components/configuration/lookup-table/ModalDetail.vue'
import LookupTableTable from '@/components/configuration/lookup-table/Table.vue'
import LookupTableIndex from '@/pages/configuration/lookup-table/index.vue'
import { formatClusterOptions } from '@/app/api/clusters.api'
import { useAppStore } from '@/stores/app.store'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import appConstant from '@@/shared/constants/app.constant'
import { FormMode } from '@@/shared/types/app.type'
import type { ILookupTable } from '@@/shared/types/lookup-table.type'

const cluster1 = '/patrolli-cluster-01'
const cluster2 = '/patrolli-cluster-02'

const row = (id: string, overrides: Partial<ILookupTable> = {}): ILookupTable => ({
	lookup_table_id: id,
	name: `Table ${id}`,
	adm_status: 1,
	source: { type: 'processor', columns: [{ name: 'ip', value_type: 'ip' }] },
	key: { type: 'hash', key_columns: ['ip', 'site'] },
	last_updated: '2026-12-28T00:00:00Z',
	cluster_url: cluster1,
	cluster_name: 'patrolli-cluster-01',
	...overrides
})

const listResponse = (lookup_tables: ILookupTable[], total = lookup_tables.length) => ({
	status_code: 200,
	success: true,
	data: { lookup_tables, total }
})

const stubs = {
	...globalStubs,
	UiInput: {
		props: ['modelValue'],
		emits: ['update:modelValue'],
		template:
			'<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
	},
	AppTable: {
		name: 'AppTable',
		props: ['columns', 'data'],
		emits: ['update:page', 'update:selected'],
		template: `<table><tr v-for="item in data" :key="item.cluster_url + item.lookup_table_id">
			<td v-for="column in [...columns, { key: 'action' }]" :key="column.key" :data-col="column.key">
				<slot :name="'col.' + column.key" :data="item" />
			</td>
		</tr></table>`
	},
	AppTableLabels: true,
	AppBulkActionBar: true,
	AppModalBulkStatus: true,
	ModalLookupTableForm: { template: '<div class="modal-form-stub" />' },
	ModalDetail: {
		name: 'ModalDetail',
		props: ['showModal', 'lookupTable'],
		emits: ['dismiss'],
		template: '<div class="modal-detail-stub">{{ lookupTable?.name }}</div>'
	}
}

describe('Lookup Tables list', () => {
	let pinia: ReturnType<typeof createPinia>
	let requests: Array<{ params: Record<string, unknown>; clusters?: string[] }>

	// Answers in order and repeats the last response. The store passes its live filter
	// object, so the params are copied at request time.
	const respondWith = (...responses: ReturnType<typeof listResponse>[]) => {
		vi.mocked(httpService.get).mockImplementation(async (_path, config, clusters) => {
			requests.push({ params: { ...config?.params }, clusters })
			return responses.length > 1 ? responses.shift() : responses[0]
		})
	}

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
		mockRoute.path = '/configuration/lookup-table'
		// The context reset restores mocks, which drops this implementation
		mockReplace.mockImplementation(async ({ query }) => {
			mockRoute.query = { ...query }
		})
		useAppStore().availableClusters = formatClusterOptions([
			{ name: 'patrolli-cluster-01', value: cluster1 },
			{ name: 'patrolli-cluster-02', value: cluster2 }
		])
		requests = []
		vi.mocked(httpService.get).mockReset()
		vi.mocked(httpService.delete).mockReset()
		respondWith(listResponse([row('lt-1')], 30))
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	const mountTable = async () => {
		const wrapper = mount(LookupTableTable, { global: { plugins: [pinia], stubs } })
		await flushPromises()
		return wrapper
	}

	const clickMenu = async (
		wrapper: Awaited<ReturnType<typeof mountTable>>,
		label: string,
		index = 0
	) => {
		const items = wrapper
			.findAll('[data-col="action"] .dropdown-content > div')
			.filter((item) => item.text() === label)
		await items[index]!.trigger('click')
	}

	it('loads the page described by the URL from the selected cluster', async () => {
		mockRoute.query = {
			cluster: 'patrolli-cluster-02',
			name: 'rout',
			page: '2',
			limit: '25'
		}

		await mountTable()

		expect(requests).toEqual([
			{ params: { name: 'rout', limit: 25, offset: 25 }, clusters: [cluster2] }
		])
	})

	it('goes back to page 1 when searching, and Reset clears the search', async () => {
		vi.useFakeTimers()
		mockRoute.query = { cluster: 'patrolli-cluster-01', page: '3' }
		const wrapper = await mountTable()
		requests = []

		await wrapper.find('input').setValue('rout')
		await vi.advanceTimersByTimeAsync(499)
		expect(requests).toEqual([])
		await vi.advanceTimersByTimeAsync(1)

		expect(requests).toEqual([
			{ params: { name: 'rout', limit: 10, offset: 0 }, clusters: [cluster1] }
		])
		expect(mockRoute.query).toEqual({ cluster: 'patrolli-cluster-01', name: 'rout' })

		requests = []
		await wrapper
			.findAll('button')
			.find((button) => button.text() === 'Reset')!
			.trigger('click')
		await vi.advanceTimersByTimeAsync(500)

		expect(requests.map((call) => call.params)).toEqual([
			{ name: undefined, limit: 10, offset: 0 }
		])
		expect(mockRoute.query).toEqual({ cluster: 'patrolli-cluster-01' })
	})

	it('requests the chosen page once and keeps it in the URL', async () => {
		const wrapper = await mountTable()
		requests = []

		wrapper
			.findComponent({ name: 'AppTable' })
			.vm.$emit('update:page', { page: 2, limit: 25, offset: 25 })
		await flushPromises()

		expect(requests.map((call) => call.params)).toEqual([
			{ name: undefined, limit: 25, offset: 25 }
		])
		expect(mockRoute.query).toEqual({ page: '2', limit: '25' })
	})

	it('describes hash and prefix keys', async () => {
		respondWith(
			listResponse([
				row('lt-1'),
				row('lt-2', { key: { type: 'prefix', prefix_column: 'cidr' } }),
				row('lt-3', {
					key: { type: 'prefix', prefix_column: 'cidr', partition_columns: ['vrf'] }
				})
			])
		)

		const wrapper = await mountTable()

		expect(wrapper.findAll('[data-col="key"] > div').map((cell) => cell.text())).toEqual([
			'ip, site',
			'cidr',
			'cidr (by vrf)'
		])
		expect(wrapper.find('[data-col="source"]').text()).toBe('processor')
	})

	it('opens and closes the detail of a row', async () => {
		const wrapper = await mountTable()

		await clickMenu(wrapper, 'View Detail')
		expect(wrapper.find('.modal-detail-stub').text()).toBe('Table lt-1')

		wrapper.findComponent({ name: 'ModalDetail' }).vm.$emit('dismiss')
		await flushPromises()
		expect(wrapper.find('.modal-detail-stub').exists()).toBe(false)
	})

	it.each([
		['Edit Lookup Table', FormMode.UPDATE],
		['Clone Lookup Table', FormMode.CLONE]
	])('opens the form from the %s menu', async (label, mode) => {
		const wrapper = await mountTable()
		expect(wrapper.find('.modal-form-stub').exists()).toBe(false)

		await clickMenu(wrapper, label)

		const store = useLookupTableStore()
		expect(wrapper.find('.modal-form-stub').exists()).toBe(true)
		expect(store.lookupTableFormMode).toBe(mode)
		expect(store.currentLookupTable?.lookup_table_id).toBe('lt-1')
	})

	it('asks to be dismissed when the detail dialog is closed', async () => {
		const wrapper = mount(LookupTableDetail, {
			props: { showModal: true, lookupTable: row('lt-1') },
			global: {
				stubs: {
					...globalStubs,
					AppTableLabels: true,
					UiDialog: {
						name: 'UiDialog',
						props: ['open'],
						emits: ['update:open'],
						template: '<div><slot /></div>'
					},
					UiDialogContent: { template: '<div><slot /></div>' },
					UiDialogHeader: true,
					UiDialogFooter: true
				}
			}
		})
		const dialog = wrapper.findComponent({ name: 'UiDialog' })
		expect(dialog.props('open')).toBe(true)
		expect(wrapper.text()).toContain('Table lt-1')

		dialog.vm.$emit('update:open', false)

		expect(wrapper.emitted('dismiss')).toHaveLength(1)
	})

	it("deletes on the row's own cluster only after confirmation, then refetches once", async () => {
		respondWith(listResponse([row('lt-1'), row('lt-1', { cluster_url: cluster2 })]))
		vi.mocked(httpService.delete).mockResolvedValueOnce('')
		const wrapper = await mountTable()
		requests = []

		await clickMenu(wrapper, 'Delete Lookup Table', 1)
		expect(httpService.delete).not.toHaveBeenCalled()

		await confirmMock.mock.calls[0]![0].onConfirm()

		expect(httpService.delete).toHaveBeenCalledWith(
			'/api/lookup-tables/lt-1',
			{ rethrowErrors: true },
			[cluster2]
		)
		expect(requests).toHaveLength(1)
	})

	it('steps back a page when the last row of the last page is deleted', async () => {
		mockRoute.query = { page: '2' }
		respondWith(
			listResponse([row('lt-11')], 11),
			listResponse([], 10),
			listResponse([row('lt-1')], 10)
		)
		vi.mocked(httpService.delete).mockResolvedValueOnce('')
		const wrapper = await mountTable()

		await clickMenu(wrapper, 'Delete Lookup Table')
		await confirmMock.mock.calls[0]![0].onConfirm()
		await flushPromises()

		expect(requests.map((call) => call.params.offset)).toEqual([10, 10, 0])
		expect(mockRoute.query).toEqual({})
	})

	it('keeps the row and the dialog when deleting fails', async () => {
		const failure = { status: 409, data: { error: { detail: 'Still in use' } } }
		vi.mocked(httpService.delete).mockRejectedValueOnce(failure)
		const wrapper = await mountTable()
		requests = []

		await clickMenu(wrapper, 'Delete Lookup Table')

		// useConfirm keeps the dialog open when onConfirm rejects
		await expect(confirmMock.mock.calls[0]![0].onConfirm()).rejects.toBe(failure)
		expect(useLookupTableStore().lookupTables).toHaveLength(1)
		expect(requests).toEqual([])
	})

	it('resets the filter when leaving the page', async () => {
		mockRoute.query = { name: 'rout', page: '2' }
		const wrapper = mount(LookupTableIndex, { global: { plugins: [pinia], stubs } })
		await flushPromises()
		const store = useLookupTableStore()
		expect(store.filter.name).toBe('rout')

		wrapper.unmount()

		expect(store.filter).toEqual({ name: undefined, limit: 10, offset: 0 })
		expect(store.currentLookupTable).toBeNull()
	})

	it('is reachable from the configuration menu', () => {
		expect(appConstant.menuNavConfiguration).toContainEqual({
			key: 'lookup-table',
			label: 'Lookup Tables',
			to: '/configuration/lookup-table'
		})
	})
})
