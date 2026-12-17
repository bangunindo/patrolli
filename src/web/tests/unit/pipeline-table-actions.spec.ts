// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PipelineTable from '@/components/pipeline/Table.vue'
import { usePipelineStore } from '@/stores/pipelines.store'
import type { IPipelineItem } from '@@/shared/types/pipeline.type'
import pipelinesApi from '@/app/api/pipelines.api'

const mockConfirm = vi.fn()
const mockSetConfirmLoadingText = vi.fn()

vi.mock('@/composables/useConfirm', () => ({
	useConfirm: () => ({
		confirm: mockConfirm,
		setConfirmLoadingText: mockSetConfirmLoadingText
	})
}))

vi.mock('vue-router', () => ({
	useRoute: () => ({ query: {} }),
	useRouter: () => ({
		push: vi.fn(),
		replace: vi.fn().mockResolvedValue(undefined)
	})
}))

describe('Pipeline Table & Bulk Selection', () => {
	const mountedWrappers: VueWrapper[] = []

	afterEach(() => {
		while (mountedWrappers.length > 0) {
			mountedWrappers.pop()?.unmount()
		}
		vi.restoreAllMocks()
		mockConfirm.mockReset()
		mockSetConfirmLoadingText.mockReset()
	})

	const dummyPipelines: IPipelineItem[] = [
		{
			id: 'pipe-1',
			name: 'Network Telemetry Pipeline',
			code: 'pipe-net-tel-01',
			status: 'running',
			adm_status: 1,
			access: 'public',
			assignedHostsCount: 4,
			assignedSinksCount: 2,
			lastUpdate: '2 mins ago',
			assignedHosts: ['h1', 'h2'],
			assignedSinks: ['s1'],
			cluster_url: 'http://test-cluster'
		},
		{
			id: 'pipe-2',
			name: 'Infrastructure Log Pipeline',
			code: 'pipe-inf-log-07',
			status: 'stopped',
			adm_status: 0,
			access: 'private',
			assignedHostsCount: 8,
			assignedSinksCount: 3,
			lastUpdate: '1 hour ago',
			assignedHosts: ['h3'],
			assignedSinks: ['s2'],
			cluster_url: 'http://test-cluster'
		},
		{
			id: 'pipe-3',
			name: 'App Metrics Pipeline',
			code: 'pipe-app-met-03',
			status: 'stopped',
			adm_status: 0,
			access: 'public',
			assignedHostsCount: 2,
			assignedSinksCount: 1,
			lastUpdate: 'yesterday',
			assignedHosts: [],
			assignedSinks: [],
			cluster_url: 'http://test-cluster'
		}
	]

	const commonStubs = {
		AppTable: {
			props: ['columns', 'data', 'selected'],
			emits: ['update:selected'],
			template: `
				<div v-if="data?.length" class="mock-app-table">
					<slot name="col.name" :data="data[0]" />
					<slot name="col.status" :data="data[0]" />
					<slot name="col.access" :data="data[0]" />
					<slot name="col.assigned_resources" :data="data[0]" />
					<slot name="col.action" :data="data[0]" />
				</div>
			`
		},
		UiIcon: true,
		UiInput: {
			props: ['modelValue', 'placeholder'],
			template:
				'<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
		},
		UiButton: {
			props: ['disabled'],
			template:
				'<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot/></button>'
		},
		UiDropdownMenu: { template: '<div><slot/></div>' },
		UiDropdownMenuTrigger: { template: '<div><slot/></div>' },
		UiDropdownMenuContent: { template: '<div><slot/></div>' },
		UiDropdownMenuItem: { template: '<div><slot/></div>' },
		UiDropdownMenuSeparator: true,
		UiDialog: {
			props: ['open'],
			template: '<div v-if="open" class="mock-modal"><slot/></div>'
		},
		UiDialogContent: { template: '<div><slot/></div>' },
		UiDialogHeader: { template: '<div><slot/></div>' },
		UiDialogTitle: { template: '<div><slot/></div>' },
		UiDialogDescription: { template: '<div><slot/></div>' },
		UiDialogFooter: { template: '<div><slot/></div>' }
	}

	it('bulkUpdatePipelineStatus calls BFF bulk-update and updates local pipeline statuses', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = usePipelineStore()
		store.pipelines = JSON.parse(JSON.stringify(dummyPipelines))

		const bulkUpdateSpy = vi.spyOn(pipelinesApi, 'bulkUpdatePipelines').mockResolvedValue({
			success: true,
			data: {
				succeeded: [
					{ pipeline_id: 'pipe-2', cluster_url: 'http://test-cluster' },
					{ pipeline_id: 'pipe-3', cluster_url: 'http://test-cluster' }
				],
				failed: []
			}
		} as any)

		const result = await store.bulkUpdatePipelineStatus(
			[dummyPipelines[1]!, dummyPipelines[2]!],
			1
		)

		expect(bulkUpdateSpy).toHaveBeenCalledWith(
			{
				items: [
					{ pipeline_id: 'pipe-2', adm_status: 1, cluster_url: 'http://test-cluster' },
					{ pipeline_id: 'pipe-3', adm_status: 1, cluster_url: 'http://test-cluster' }
				]
			},
			expect.objectContaining({
				suppressSuccessToast: true,
				suppressErrorToast: true,
				rethrowErrors: true
			})
		)
		expect(result.succeeded).toHaveLength(2)
		expect(result.failed).toHaveLength(0)
		expect(store.pipelines[1]?.status).toBe('running')
		expect(store.pipelines[2]?.status).toBe('running')
	})

	it('bulkDeletePipelines calls BFF bulk-delete and removes succeeded pipelines', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = usePipelineStore()
		store.pipelines = JSON.parse(JSON.stringify(dummyPipelines))

		vi.spyOn(pipelinesApi, 'bulkDeletePipelines').mockResolvedValue({
			success: true,
			data: {
				succeeded: [{ pipeline_id: 'pipe-1', cluster_url: 'http://test-cluster' }],
				failed: [
					{
						pipeline_id: 'pipe-2',
						cluster_url: 'http://test-cluster',
						error: 'Delete rejected'
					}
				]
			}
		} as any)

		const result = await store.bulkDeletePipelines([dummyPipelines[0]!, dummyPipelines[1]!])

		expect(result.succeeded).toHaveLength(1)
		expect(result.failed).toHaveLength(1)
		expect(store.pipelines.map((p) => p.id)).toEqual(['pipe-2', 'pipe-3'])
	})

	it('displays BulkActionBar when table rows are selected and supports Select all / Unselect all', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = usePipelineStore()
		vi.spyOn(store, 'fetchPipelines').mockResolvedValue(undefined)
		store.pipelines = JSON.parse(JSON.stringify(dummyPipelines))
		store.pagination.totalRecords = 10

		const wrapper = mount(PipelineTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		expect(wrapper.find('[data-testid="pipeline-bulk-action-bar"]').exists()).toBe(false)

		const appTable = wrapper.findComponent(commonStubs.AppTable)
		appTable.vm.$emit('update:selected', [dummyPipelines[0], dummyPipelines[1]])
		await flushPromises()

		const bar = wrapper.find('[data-testid="pipeline-bulk-action-bar"]')
		expect(bar.exists()).toBe(true)
		expect(bar.text()).toContain('2 pipelines selected · this page')
		expect(bar.text()).toContain('Select all (10)')
		expect(bar.text()).toContain('Unselect all')
		expect(bar.text()).toContain('Update status')
		expect(bar.text()).toContain('Delete')

		const selectAllBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Select all (10)'))
		await selectAllBtn?.trigger('click')
		await flushPromises()
		expect(bar.text()).toContain('10 pipelines selected · all pages')

		const unselectAllBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Unselect all'))
		await unselectAllBtn?.trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-testid="pipeline-bulk-action-bar"]').exists()).toBe(false)
	})

	it('opens ModalBulkStatus with Running and Stopped options and narrows selection on partial failure', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = usePipelineStore()
		vi.spyOn(store, 'fetchPipelines').mockResolvedValue(undefined)
		store.pipelines = JSON.parse(JSON.stringify(dummyPipelines))
		store.pagination.totalRecords = 3

		vi.spyOn(store, 'bulkUpdatePipelineStatus').mockResolvedValue({
			succeeded: [dummyPipelines[0]!],
			failed: [{ item: dummyPipelines[1]!, error: 'Upstream error' }]
		})

		const wrapper = mount(PipelineTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		const appTable = wrapper.findComponent(commonStubs.AppTable)
		appTable.vm.$emit('update:selected', [dummyPipelines[0], dummyPipelines[1]])
		await flushPromises()

		const bar = wrapper.find('[data-testid="pipeline-bulk-action-bar"]')
		const updateStatusBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Update status'))
		await updateStatusBtn?.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('Update Pipeline Status')
		expect(wrapper.text()).toContain('Running')
		expect(wrapper.text()).toContain('Stopped')

		const stoppedRadio = wrapper.find('input[type="radio"][value="0"]')
		await stoppedRadio.setValue(true)

		const confirmStatusBtn = wrapper
			.findAll('.mock-modal button')
			.find((btn) => btn.text().includes('Update Status'))
		await confirmStatusBtn?.trigger('click')
		await flushPromises()

		expect(store.bulkUpdatePipelineStatus).toHaveBeenCalledWith(
			[dummyPipelines[0], dummyPipelines[1]],
			0,
			expect.any(Function)
		)
		expect(bar.text()).toContain('1 pipeline selected · this page')
	})

	it('opens single-row status confirmation modal when promptStatusSingle is triggered', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = usePipelineStore()
		vi.spyOn(store, 'fetchPipelines').mockResolvedValue(undefined)
		store.pipelines = JSON.parse(JSON.stringify(dummyPipelines))

		const wrapper = mount(PipelineTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		const vm = wrapper.vm as any
		expect(vm.showModalStatus).toBe(false)

		vm.promptStatusSingle(dummyPipelines[0], 'stop')
		expect(vm.showModalStatus).toBe(true)
		expect(vm.statusModalTitle).toBe('Stop Pipeline')
		expect(vm.statusModalMessage).toContain('Network Telemetry Pipeline')
	})
})
