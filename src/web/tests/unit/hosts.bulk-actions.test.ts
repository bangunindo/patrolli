// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import '@/prototypes/string.prototype'
import {
	globalStubs,
	mockReplace,
	mockRoute,
	resetConfigurationFilterTestContext
} from './helpers/configuration-filters.setup'

const { mockConfirm, mockSetConfirmLoadingText, mockToast } = vi.hoisted(() => ({
	mockConfirm: vi.fn(),
	mockSetConfirmLoadingText: vi.fn(),
	mockToast: {
		success: vi.fn(),
		warning: vi.fn(),
		error: vi.fn()
	}
}))

vi.stubGlobal('definePageMeta', vi.fn())

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		push: vi.fn(),
		replace: mockReplace
	})
}))

vi.mock('@/composables/useConfirm', () => ({
	useConfirm: () => ({
		confirm: mockConfirm,
		setConfirmLoadingText: mockSetConfirmLoadingText
	})
}))

vi.mock('vue-sonner', () => ({
	toast: mockToast
}))

vi.mock('@/app/services/http.service', async () => {
	const { createHttpServiceMock } = await import('./helpers/configuration-filters.setup')
	return createHttpServiceMock()
})

vi.mock('@/app/api/hosts.api', async () => {
	const { createHostsApiMock } = await import('./helpers/configuration-filters.setup')
	const base = createHostsApiMock()
	return {
		default: {
			...base.default,
			updateHost: vi.fn().mockResolvedValue({ success: true, data: {} }),
			deleteHost: vi.fn().mockResolvedValue({ success: true, data: {} }),
			bulkUpdateHosts: vi
				.fn()
				.mockResolvedValue({ success: true, data: { succeeded: [], failed: [] } }),
			bulkDeleteHosts: vi
				.fn()
				.mockResolvedValue({ success: true, data: { succeeded: [], failed: [] } })
		}
	}
})

import hostsApi from '@/app/api/hosts.api'
import templatesApi from '@/app/api/templates.api'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import HostFilterSidebar from '@/components/configuration/host/FilterSidebar.vue'
import ModalBulkTemplates from '@/components/configuration/host/ModalBulkTemplates.vue'
import HostTable from '@/components/configuration/host/Table.vue'
import { useHostsStore } from '@/stores/hosts.store'
import type { IHost } from '@@/shared/types/host.type'

const makeHost = (overrides: Partial<IHost> = {}): IHost => ({
	host_id: 'host-1',
	name: 'web-01',
	adm_status: 1,
	labels: { env: 'prod' },
	last_updated: '2026-01-01T00:00:00Z',
	cluster_url: '/cluster-1',
	templates: [],
	...overrides
})

const mockHostsPage = (hosts: IHost[], total = hosts.length) => ({
	success: true,
	status_code: 200,
	data: { hosts, total }
})

const dialogStubs = {
	...globalStubs,
	UiDialog: {
		props: ['open'],
		template: '<div v-if="open" class="dialog-stub"><slot /></div>'
	},
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<div><slot /></div>' },
	UiDialogDescription: { template: '<div><slot /></div>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiTabs: {
		props: ['modelValue'],
		emits: ['update:modelValue'],
		template: '<div class="tabs-stub"><slot /></div>'
	},
	UiTabsList: { template: '<div><slot /></div>' },
	UiTabsTrigger: {
		props: ['value'],
		template: '<button type="button"><slot /></button>'
	},
	UiTabsContent: {
		props: ['value'],
		template: '<div><slot /></div>'
	},
	UiCheckbox: {
		props: ['checked', 'disabled'],
		emits: ['update:checked'],
		template:
			'<input type="checkbox" :checked="Boolean(checked)" :disabled="Boolean(disabled)" @change="$emit(\'update:checked\', $event.target.checked)" />'
	},
	UiDropdownMenuItem: {
		template: '<button type="button" class="ui-dropdown-menu-item"><slot /></button>'
	},
	AppInputAutocomplete: {
		props: ['modelValue', 'options', 'disabled', 'loading'],
		emits: ['update:modelValue', 'search'],
		template:
			'<div class="app-input-autocomplete-stub" :data-disabled="String(Boolean(disabled))" />'
	}
}

describe('Hosts Bulk Actions & Selection Bar', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	const mountHostTable = async (options?: { withActionSlot?: boolean }) => {
		const wrapper = mount(HostTable, {
			global: {
				plugins: [pinia],
				stubs: {
					...dialogStubs,
					AppTable: {
						props: ['selected', 'selectionKey', 'data'],
						emits: ['update:selected', 'update:page'],
						template: options?.withActionSlot
							? `<div class="app-table-stub"><slot v-for="row in data" :key="row.host_id" name="col.action" :data="row" /></div>`
							: '<div class="app-table-stub" />'
					}
				}
			}
		})
		await flushPromises()
		return wrapper
	}

	const clickBarButton = async (wrapper: ReturnType<typeof mount>, label: string) => {
		const btn = wrapper
			.findComponent(AppBulkActionBar)
			.findAll('button')
			.find((b) =>
				label.endsWith('*')
					? b.text().trim().startsWith(label.slice(0, -1))
					: b.text().trim() === label
			)
		await btn!.trigger('click')
		await flushPromises()
	}

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
		vi.clearAllMocks()
		vi.mocked(hostsApi.deleteHost)
			.mockReset()
			.mockResolvedValue({ success: true, status_code: 200 })
	})

	it('renders BulkActionBar above sidebar/table row when hosts are selected and hides when empty', async () => {
		const page1Hosts = [makeHost({ host_id: 'h-1', name: 'h-1' })]
		vi.mocked(hostsApi.getHosts).mockResolvedValue(mockHostsPage(page1Hosts, 20))

		const wrapper = await mountHostTable()
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)

		wrapper.findComponent(AppTable).vm.$emit('update:selected', [page1Hosts[0]])
		await flushPromises()

		const bar = wrapper.find('[data-testid="host-bulk-action-bar"]')
		expect(bar.exists()).toBe(true)
		expect(bar.text()).toContain('1 host selected · this page')
		expect(bar.text()).toContain('Unselect all')
		expect(bar.text()).toContain('Link template')
		expect(bar.text()).toContain('Update status')
		expect(bar.text()).toContain('Delete')

		const rootChildren = wrapper.find('.w-full.flex.flex-col.gap-4').element.children
		expect(rootChildren[0]?.getAttribute('data-testid')).toBe('host-filter-toolbar')
		expect(rootChildren[1]?.getAttribute('data-testid')).toBe('host-bulk-action-bar')
	})

	it('persists selected hosts across page changes, updates scope label to all pages, and clears on Unselect all or filter change', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', adm_status: 1 })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', adm_status: 1 })
		const store = useHostsStore()

		vi.mocked(hostsApi.getHosts).mockResolvedValueOnce(mockHostsPage([h1], 20))
		const wrapper = await mountHostTable()

		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1])
		await flushPromises()

		vi.mocked(hostsApi.getHosts).mockResolvedValueOnce(mockHostsPage([h2], 20))
		wrapper.findComponent(AppTable).vm.$emit('update:page', { limit: 10, offset: 10, page: 2 })
		await flushPromises()

		const bar = wrapper.find('[data-testid="host-bulk-action-bar"]')
		expect(bar.exists()).toBe(true)
		expect(bar.text()).toContain('1 host selected · all pages')

		await clickBarButton(wrapper, 'Unselect all')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)

		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h2])
		await flushPromises()
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(true)

		store.filter.name = 'search-term'
		await flushPromises()
		wrapper.findComponent(HostFilterSidebar).vm.$emit('apply', {
			monitored_by: 'node-1',
			adm_status: undefined,
			labels: undefined,
			template_ids: undefined
		})
		await flushPromises()
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)
	})

	it('bulkUpdateHostStatus calls POST /api/hosts/bulk-update in sequential chunks of 50 with progress and stops fail-fast on batch error', async () => {
		const store = useHostsStore()
		const manyHosts = Array.from({ length: 120 }, (_, i) =>
			makeHost({
				host_id: `h-${i}`,
				name: `host-${i}`,
				cluster_url: i % 2 === 0 ? '/c1' : '/c2',
				labels: { env: 'prod' }
			})
		)
		store.hosts = manyHosts.slice(0, 10)

		const progressUpdates: Array<{ processed: number; total: number }> = []
		vi.mocked(hostsApi.bulkUpdateHosts).mockImplementation(async (payload) => ({
			success: true,
			status_code: 200,
			data: {
				succeeded: payload.items.map((item) => ({
					host_id: item.host_id,
					cluster_url: item.cluster_url
				})),
				failed: []
			}
		}))

		const result = await store.bulkUpdateHostStatus(manyHosts, 0, (p) =>
			progressUpdates.push(p)
		)

		expect(hostsApi.bulkUpdateHosts).toHaveBeenCalledTimes(3)
		expect(vi.mocked(hostsApi.bulkUpdateHosts).mock.calls[0]?.[0].items).toHaveLength(50)
		expect(vi.mocked(hostsApi.bulkUpdateHosts).mock.calls[1]?.[0].items).toHaveLength(50)
		expect(vi.mocked(hostsApi.bulkUpdateHosts).mock.calls[2]?.[0].items).toHaveLength(20)
		expect(progressUpdates).toEqual([
			{ processed: 50, total: 120 },
			{ processed: 100, total: 120 },
			{ processed: 120, total: 120 }
		])
		expect(result.succeeded).toHaveLength(120)
		expect(result.failed).toHaveLength(0)

		vi.mocked(hostsApi.bulkUpdateHosts).mockReset()
		vi.mocked(hostsApi.bulkUpdateHosts).mockRejectedValueOnce(new Error('Gateway timeout'))

		const failResult = await store.bulkUpdateHostStatus(manyHosts, 1)
		expect(hostsApi.bulkUpdateHosts).toHaveBeenCalledTimes(1)
		expect(failResult.succeeded).toHaveLength(0)
		expect(failResult.failed).toHaveLength(120)
		expect(failResult.failed[0]?.error).toBe('Gateway timeout')
	})

	it('handles bulk status update success, partial failure, and total failure (keeping modal open without refetch)', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', adm_status: 1, cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', adm_status: 1, cluster_url: '/c2' })
		vi.mocked(hostsApi.getHosts).mockResolvedValue(mockHostsPage([h1, h2], 2))

		const wrapper = await mountHostTable()
		const statusModal = wrapper.findComponent(AppModalBulkStatus)

		// 1. Total failure: keeps modal open, skips refetch, includes firstError
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [],
				failed: [
					{ host_id: 'h-1', cluster_url: '/c1', error: 'Upstream permission denied' }
				]
			}
		})
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1])
		await flushPromises()
		await clickBarButton(wrapper, 'Update status')
		expect(statusModal.props('showModal')).toBe(true)

		statusModal.vm.$emit('confirm', 0)
		await flushPromises()
		expect(hostsApi.getHosts).toHaveBeenCalledTimes(1)
		expect(statusModal.props('showModal')).toBe(true)
		expect(mockToast.error).toHaveBeenCalledWith(
			'Failed to update status for 1 host(s): Upstream permission denied'
		)

		// 2. Partial failure: closes modal, keeps failed host selected, warns with firstError
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ host_id: 'h-1', cluster_url: '/c1' }],
				failed: [{ host_id: 'h-2', cluster_url: '/c2', error: 'Status blocked' }]
			}
		})
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1, h2])
		await flushPromises()
		statusModal.vm.$emit('confirm', 0)
		await flushPromises()
		expect(mockToast.warning).toHaveBeenCalledWith(
			'Updated 1 host(s) to Inactive; 1 failed: Status blocked'
		)
		expect(statusModal.props('showModal')).toBe(false)

		// 3. Full success: clears selection and shows success toast
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ host_id: 'h-2', cluster_url: '/c2' }],
				failed: []
			}
		})
		await clickBarButton(wrapper, 'Update status')
		statusModal.vm.$emit('confirm', 0)
		await flushPromises()
		expect(mockToast.success).toHaveBeenCalledWith('Updated status to Inactive for 1 host(s)')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)
	})

	it('triggers bulk delete confirmation, handles partial and total failure, and keeps failed hosts selected', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', cluster_url: '/c2' })
		vi.mocked(hostsApi.getHosts).mockResolvedValue(mockHostsPage([h1, h2], 2))
		mockConfirm.mockImplementation(async (opts: any) => {
			await opts.onConfirm()
		})

		const wrapper = await mountHostTable()

		// Total failure: skips refetch and includes firstError
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [],
				failed: [{ host_id: 'h-1', cluster_url: '/c1', error: 'Host is locked' }]
			}
		})
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1])
		await flushPromises()
		await clickBarButton(wrapper, 'Delete')
		expect(hostsApi.getHosts).toHaveBeenCalledTimes(1)
		expect(mockToast.error).toHaveBeenCalledWith('Failed to delete 1 host(s): Host is locked')

		// Partial failure: updates progress text and keeps failed host selected
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ host_id: 'h-1', cluster_url: '/c1' }],
				failed: [{ host_id: 'h-2', cluster_url: '/c2', error: 'Delete blocked' }]
			}
		})
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1, h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Delete')

		expect(mockSetConfirmLoadingText).toHaveBeenCalledWith('Deleting 0 / 2...')
		expect(mockSetConfirmLoadingText).toHaveBeenCalledWith('Deleting 2 / 2...')
		expect(mockToast.warning).toHaveBeenCalledWith(
			'Deleted 1 host(s); 1 failed: Delete blocked'
		)
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'1 host selected'
		)
	})

	it('virtual select-all selects across pages without immediate fetch, supports exclusions, and lazy-fetches on action', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', cluster_url: '/c1' })
		const h3 = makeHost({ host_id: 'h-3', name: 'host-3', cluster_url: '/c2' })

		vi.mocked(hostsApi.getHosts).mockResolvedValueOnce(mockHostsPage([h1, h2], 3))
		const wrapper = await mountHostTable()

		const appTable = wrapper.findComponent(AppTable)
		appTable.vm.$emit('update:selected', [h1])
		await flushPromises()

		const bar = wrapper.findComponent(AppBulkActionBar)
		expect(bar.text()).toContain('Select all (3)')
		expect(bar.text()).toContain('1 host selected · this page')

		const callsBeforeSelectAll = vi.mocked(hostsApi.getHosts).mock.calls.length
		await clickBarButton(wrapper, 'Select all (3)')

		expect(vi.mocked(hostsApi.getHosts).mock.calls.length).toBe(callsBeforeSelectAll)
		expect(bar.text()).toContain('3 hosts selected · all pages')
		expect(bar.text()).not.toContain('Select all (3)')
		expect(appTable.props('selected')).toHaveLength(2)

		vi.mocked(hostsApi.getHosts).mockResolvedValueOnce(mockHostsPage([h3], 3))
		appTable.vm.$emit('update:page', { limit: 2, offset: 2, page: 2 })
		await flushPromises()
		expect(appTable.props('selected')).toEqual([h3])

		appTable.vm.$emit('update:selected', [])
		await flushPromises()
		expect(bar.text()).toContain('2 hosts selected · all pages')
		expect(bar.text()).toContain('Select all (3)')

		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h1, h2, h3], 3))
			.mockResolvedValueOnce(mockHostsPage([h3], 3))
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValue({
			success: true,
			status_code: 200,
			data: {
				succeeded: [
					{ host_id: 'h-1', cluster_url: '/c1' },
					{ host_id: 'h-2', cluster_url: '/c1' }
				],
				failed: []
			}
		})

		await clickBarButton(wrapper, 'Update status')
		wrapper.findComponent(AppModalBulkStatus).vm.$emit('confirm', 0)
		await flushPromises()

		expect(hostsApi.bulkUpdateHosts).toHaveBeenCalledWith(
			{
				items: [
					expect.objectContaining({ host_id: 'h-1', adm_status: 0, cluster_url: '/c1' }),
					expect.objectContaining({ host_id: 'h-2', adm_status: 0, cluster_url: '/c1' })
				]
			},
			expect.any(Object)
		)
		expect(mockToast.success).toHaveBeenCalledWith('Updated status to Inactive for 2 host(s)')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)
	})

	it('single-row delete clears deleted host selection on 204/success and preserves selection on failure', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', cluster_url: '/c1' })
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h1, h2], 2))
			.mockResolvedValueOnce(mockHostsPage([h2], 1))
		mockConfirm.mockImplementation(async (opts: any) => {
			await opts.onConfirm()
		})

		const store = useHostsStore()
		const wrapper = await mountHostTable({ withActionSlot: true })
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1])
		await flushPromises()
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(true)

		// 1. Explicit failure preserves selection and skips refetch
		const deleteSpy = vi
			.spyOn(store, 'deleteHost')
			.mockResolvedValueOnce({ success: false } as any)
		const callsBeforeFailedDelete = vi.mocked(hostsApi.getHosts).mock.calls.length
		const deleteBtn = wrapper
			.findAll('button, [role="menuitem"], .ui-dropdown-menu-item')
			.find((el) => el.text().includes('Delete Host'))!
		await deleteBtn.trigger('click')
		await flushPromises()

		expect(vi.mocked(hostsApi.getHosts).mock.calls.length).toBe(callsBeforeFailedDelete)
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(true)
		deleteSpy.mockRestore()

		// 2. HTTP 204 No Content (undefined) removes host from selectedHosts and refetches
		vi.mocked(hostsApi.deleteHost).mockResolvedValueOnce(undefined)
		await deleteBtn.trigger('click')
		await flushPromises()

		expect(hostsApi.deleteHost).toHaveBeenLastCalledWith('h-1', ['/c1'])
		expect(vi.mocked(hostsApi.getHosts).mock.calls.length).toBe(callsBeforeFailedDelete + 1)
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)
	})

	it('clamps pagination after bulk delete/status update and avoids redundant refetch when all deleted or refetch errors', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', adm_status: 1, cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', adm_status: 1, cluster_url: '/c1' })
		const store = useHostsStore()
		mockConfirm.mockImplementation(async (opts: any) => {
			await opts.onConfirm()
		})

		// 1. Bulk delete on page 2 clamps back to page 1
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h1], 11))
			.mockResolvedValueOnce(mockHostsPage([h2], 11))
			.mockResolvedValueOnce(mockHostsPage([], 10))
			.mockResolvedValueOnce(mockHostsPage([h1], 10))
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ host_id: 'h-2', cluster_url: '/c1' }], failed: [] }
		})

		const wrapper = await mountHostTable()
		wrapper.findComponent(AppTable).vm.$emit('update:page', { limit: 10, offset: 10, page: 2 })
		await flushPromises()
		expect(store.pagination.currentPage).toBe(2)

		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Delete')
		expect(store.pagination.currentPage).toBe(1)
		expect(store.filter.offset).toBe(0)
		expect(store.hosts).toEqual([h1])

		// 2. Bulk status update on page 2 clamps back to page 1
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h2], 11))
			.mockResolvedValueOnce(mockHostsPage([], 10))
			.mockResolvedValueOnce(mockHostsPage([h1], 10))
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ host_id: 'h-2', cluster_url: '/c1' }], failed: [] }
		})

		wrapper.findComponent(AppTable).vm.$emit('update:page', { limit: 10, offset: 10, page: 2 })
		await flushPromises()
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Update status')
		wrapper.findComponent(AppModalBulkStatus).vm.$emit('confirm', 0)
		await flushPromises()
		expect(store.pagination.currentPage).toBe(1)

		// 3. Delete all hosts from page 2 resets to page 1 without extra refetch (total === 0)
		vi.mocked(hostsApi.getHosts).mockClear()
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h2], 11))
			.mockResolvedValueOnce(mockHostsPage([], 0))
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ host_id: 'h-2', cluster_url: '/c1' }], failed: [] }
		})

		wrapper.findComponent(AppTable).vm.$emit('update:page', { limit: 10, offset: 10, page: 2 })
		await flushPromises()
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Delete')
		expect(store.pagination.currentPage).toBe(1)
		expect(hostsApi.getHosts).toHaveBeenCalledTimes(2)

		// 4. Refetch error does not clamp page or trigger another refetch
		vi.mocked(hostsApi.getHosts).mockClear()
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h2], 11))
			.mockRejectedValueOnce(new Error('Refetch failed'))
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ host_id: 'h-2', cluster_url: '/c1' }], failed: [] }
		})

		wrapper.findComponent(AppTable).vm.$emit('update:page', { limit: 10, offset: 10, page: 2 })
		await flushPromises()
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Delete')
		expect(hostsApi.getHosts).toHaveBeenCalledTimes(2)
		expect(store.pagination.currentPage).toBe(2)
		expect(store.error).toBe('Refetch failed')
	})

	it('resets selectAllPages when fetchHosts returns 0 remaining records and clears on empty selectAllPages modal open', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', cluster_url: '/c1' })
		const hNew = makeHost({ host_id: 'h-new', name: 'host-new', cluster_url: '/c1' })
		const store = useHostsStore()

		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h1], 2))
			.mockResolvedValueOnce(mockHostsPage([], 0))
			.mockResolvedValueOnce(mockHostsPage([hNew], 1))
			.mockResolvedValueOnce(mockHostsPage([hNew], 5))
			.mockResolvedValueOnce(mockHostsPage([], 0))

		const wrapper = await mountHostTable()
		const appTable = wrapper.findComponent(AppTable)
		appTable.vm.$emit('update:selected', [h1])
		await flushPromises()
		await clickBarButton(wrapper, 'Select all (2)')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'2 hosts selected · all pages'
		)

		await store.fetchHosts(['/c1'])
		await flushPromises()
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)

		await store.fetchHosts(['/c1'])
		await flushPromises()
		expect(appTable.props('selected')).toEqual([])

		// Empty resolve on onOpenBulkTemplates clears selection and warns without opening modal
		await store.fetchHosts(['/c1'])
		await flushPromises()
		appTable.vm.$emit('update:selected', [hNew])
		await flushPromises()
		await clickBarButton(wrapper, 'Select all (5)')
		await clickBarButton(wrapper, 'Link template')

		expect(mockToast.warning).toHaveBeenCalledWith('No matching hosts found')
		expect(wrapper.findComponent(ModalBulkTemplates).props('showModal')).toBe(false)
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').exists()).toBe(false)
	})

	it('disambiguates identical host_id across clusters in Table, AppTable, and runBulkHostBatches, and marks unaccounted hosts failed', async () => {
		const store = useHostsStore()
		const hC1 = makeHost({ host_id: 'dup-1', name: 'host-c1', cluster_url: '/c1' })
		const hC2 = makeHost({ host_id: 'dup-1', name: 'host-c2', cluster_url: '/c2' })

		vi.mocked(hostsApi.getHosts).mockResolvedValue(mockHostsPage([hC1, hC2], 2))
		const wrapper = await mountHostTable()

		const appTable = wrapper.findComponent(AppTable)
		const keyFn = appTable.props('selectionKey') as (row: IHost) => string
		expect(keyFn(hC1)).not.toBe(keyFn(hC2))

		appTable.vm.$emit('update:selected', [hC1])
		await flushPromises()
		await clickBarButton(wrapper, 'Select all*')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'2 hosts selected'
		)

		appTable.vm.$emit('update:selected', [hC2])
		await flushPromises()
		expect(appTable.props('selected')).toEqual([hC2])

		// runBulkHostBatches disambiguates by cluster_url and marks ambiguous/unaccounted items failed
		store.hosts = [hC1, hC2]
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ host_id: 'dup-1', cluster_url: '/c1' }],
				failed: [{ host_id: 'dup-1', cluster_url: '/c2', error: 'Update failed on c2' }]
			}
		})
		const result = await store.bulkUpdateHostStatus([hC1, hC2], 0)
		expect(result.succeeded).toEqual([hC1])
		expect(result.failed).toEqual([{ item: hC2, error: 'Update failed on c2' }])
		expect(store.hosts.find((h) => h.cluster_url === '/c1')?.adm_status).toBe(0)
		expect(store.hosts.find((h) => h.cluster_url === '/c2')?.adm_status).toBe(1)

		// Duplicate host_id with missing cluster_url on failed item or omitted from response -> marked failed
		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [{ host_id: 'dup-1', cluster_url: '/c1' }],
				failed: [{ host_id: 'dup-1', error: 'Ambiguous without cluster_url' }]
			}
		})
		const multiRes = await store.bulkUpdateHostStatus([hC1, hC2], 0)
		expect(multiRes.succeeded).toEqual([hC1])
		expect(multiRes.failed).toEqual([{ item: hC2, error: 'Failed to update host status' }])

		// Unscoped single-cluster host still resolves via unique ID
		const singleHost = makeHost({ host_id: 'unique-id', cluster_url: undefined })
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: { succeeded: [{ host_id: 'unique-id' }], failed: [] }
		})
		const singleRes = await store.bulkDeleteHosts([singleHost])
		expect(singleRes.succeeded).toEqual([singleHost])
		expect(singleRes.failed).toEqual([])
	})

	it('narrows selection to failed hosts before refetch resolves on partial failure in selectAllPages mode', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', adm_status: 1, cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', adm_status: 1, cluster_url: '/c1' })
		const h3 = makeHost({ host_id: 'h-3', name: 'host-3', adm_status: 1, cluster_url: '/c2' })
		const h2Refreshed = makeHost({
			host_id: 'h-2',
			name: 'host-2-fresh',
			adm_status: 1,
			cluster_url: '/c1'
		})

		let resolveRefetch!: (value: any) => void
		vi.mocked(hostsApi.getHosts)
			.mockResolvedValueOnce(mockHostsPage([h1, h2], 3))
			.mockResolvedValueOnce(mockHostsPage([h1, h2, h3], 3))
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveRefetch = resolve
					})
			)
			.mockResolvedValueOnce(mockHostsPage([h1, h2, h3], 3))

		vi.mocked(hostsApi.bulkUpdateHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [
					{ host_id: 'h-1', cluster_url: '/c1' },
					{ host_id: 'h-3', cluster_url: '/c2' }
				],
				failed: [{ host_id: 'h-2', cluster_url: '/c1', error: 'Update failed' }]
			}
		})

		const wrapper = await mountHostTable()
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1])
		await flushPromises()
		await clickBarButton(wrapper, 'Select all*')

		wrapper.findComponent(AppModalBulkStatus).vm.$emit('confirm', 0)
		await flushPromises()

		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'1 host selected · this page'
		)

		resolveRefetch(mockHostsPage([h2Refreshed], 2))
		await flushPromises()
		expect(wrapper.findComponent(AppTable).props('selected')).toEqual([h2Refreshed])

		let resolveDeleteRefetch!: (value: any) => void
		vi.mocked(hostsApi.getHosts).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveDeleteRefetch = resolve
				})
		)
		vi.mocked(hostsApi.bulkDeleteHosts).mockResolvedValueOnce({
			success: true,
			status_code: 200,
			data: {
				succeeded: [
					{ host_id: 'h-1', cluster_url: '/c1' },
					{ host_id: 'h-3', cluster_url: '/c2' }
				],
				failed: [{ host_id: 'h-2', cluster_url: '/c1', error: 'Delete failed' }]
			}
		})
		mockConfirm.mockImplementationOnce(async (opts: any) => {
			await opts.onConfirm?.()
			return 'confirm'
		})

		await clickBarButton(wrapper, 'Select all*')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain('all pages')

		await clickBarButton(wrapper, 'Delete')
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'1 host selected · this page'
		)

		resolveDeleteRefetch(mockHostsPage([h2Refreshed], 1))
		await flushPromises()
		expect(wrapper.findComponent(AppTable).props('selected')).toEqual([h2Refreshed])
	})

	it('fetchAllMatchingHosts paginates without skipping hosts in single-cluster and multi-cluster mode', async () => {
		const store = useHostsStore()
		const singleClusterHosts = Array.from({ length: 5 }, (_, i) =>
			makeHost({ host_id: `sc-${i}`, name: `sc-${i}`, cluster_url: '/c1' })
		)
		vi.mocked(hostsApi.getHosts).mockImplementation(async (query) => {
			const offset = query?.offset ?? 0
			const limit = query?.limit ?? 2
			return mockHostsPage(
				singleClusterHosts.slice(offset, offset + limit),
				singleClusterHosts.length
			)
		})

		const singleResult = await store.fetchAllMatchingHosts(['/c1'], 2)
		expect(singleResult.map((h) => h.host_id)).toEqual(singleClusterHosts.map((h) => h.host_id))

		const c1Hosts = Array.from({ length: 5 }, (_, i) =>
			makeHost({ host_id: `c1-${i}`, name: `c1-${i}`, cluster_url: '/c1' })
		)
		const c2Hosts = Array.from({ length: 2 }, (_, i) =>
			makeHost({ host_id: `c2-${i}`, name: `c2-${i}`, cluster_url: '/c2' })
		)
		vi.mocked(hostsApi.getHosts).mockImplementation(async (query) => {
			const offset = query?.offset ?? 0
			const limit = query?.limit ?? 2
			return mockHostsPage(
				[
					...c1Hosts.slice(offset, offset + limit),
					...c2Hosts.slice(offset, offset + limit)
				],
				c1Hosts.length + c2Hosts.length
			)
		})

		const multiResult = await store.fetchAllMatchingHosts(['/c1', '/c2'], 2)
		expect(multiResult).toHaveLength(7)
		expect(multiResult.map((h) => h.host_id)).toEqual(
			expect.arrayContaining([...c1Hosts, ...c2Hosts].map((h) => h.host_id))
		)
	})

	it('manages fetchTemplates stale/resetFilter state and concurrent linkHostsToTemplates loading.form', async () => {
		const store = useHostsStore()
		let resolveFirst!: (val: any) => void
		let resolveSecond!: (val: any) => void
		vi.spyOn(templatesApi, 'getTemplates')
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

		store.selection.templates = [
			{ template_id: 'stale-tpl', name: 'Stale', label: 'Stale', value: 'stale-tpl' } as any
		]
		const firstPromise = store.fetchTemplates(['/c1'])
		expect(store.selection.templates).toEqual([])
		expect(store.loading.form).toBe(true)

		const secondPromise = store.fetchTemplates(['/c2'])
		resolveSecond({
			success: true,
			status_code: 200,
			data: { templates: [{ template_id: 'tpl-c2', name: 'Cluster 2 Tpl' }], total: 1 }
		})
		await secondPromise
		expect(store.loading.form).toBe(false)
		expect(store.selection.templates[0]?.template_id).toBe('tpl-c2')

		resolveFirst({
			success: true,
			status_code: 200,
			data: { templates: [{ template_id: 'tpl-c1', name: 'Cluster 1 Tpl' }], total: 1 }
		})
		await firstPromise
		expect(store.selection.templates[0]?.template_id).toBe('tpl-c2')

		// resetFilter clears in-flight fetchTemplates state
		let resolveThird!: (val: any) => void
		vi.spyOn(templatesApi, 'getTemplates').mockReturnValueOnce(
			new Promise((resolve) => {
				resolveThird = resolve
			}) as any
		)
		const thirdPromise = store.fetchTemplates(['/c1'])
		expect(store.loading.form).toBe(true)
		store.resetFilter()
		expect(store.loading.form).toBe(false)
		expect(store.selection.templates).toEqual([])
		resolveThird({
			success: true,
			status_code: 200,
			data: { templates: [{ template_id: 'tpl-1', name: 'Linux' }], total: 1 }
		})
		await thirdPromise
		expect(store.selection.templates).toEqual([])

		// Concurrent linkHostsToTemplates keeps loading.form true until all settle
		let resolveLink1!: (val: any) => void
		let resolveLink2!: (val: any) => void
		vi.spyOn(templatesApi, 'applyTemplate')
			.mockReturnValueOnce(
				new Promise((resolve) => {
					resolveLink1 = resolve
				}) as any
			)
			.mockReturnValueOnce(
				new Promise((resolve) => {
					resolveLink2 = resolve
				}) as any
			)

		const p1 = store.linkHostsToTemplates(['h-1'], { template_id: ['tpl-1'] }, ['/c1'], {
			skipRefresh: true
		})
		const p2 = store.linkHostsToTemplates(['h-2'], { template_id: ['tpl-2'] }, ['/c2'], {
			skipRefresh: true
		})
		expect(store.loading.form).toBe(true)
		resolveLink1({ success: true })
		await p1
		expect(store.loading.form).toBe(true)
		resolveLink2({ success: true })
		await p2
		expect(store.loading.form).toBe(false)
	})

	it('resets loading.form when non-search fetchTemplates is superseded by a search fetchTemplates', async () => {
		const store = useHostsStore()
		let resolveInitial!: (val: any) => void
		let resolveSearch!: (val: any) => void

		vi.spyOn(templatesApi, 'getTemplates')
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveInitial = resolve
					})
			)
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveSearch = resolve
					})
			)

		const initialPromise = store.fetchTemplates(['/c1'])
		expect(store.loading.form).toBe(true)
		expect(store.loading.templates).toBe(true)

		const searchPromise = store.fetchTemplates(['/c1'], 'linux')
		resolveSearch({
			success: true,
			status_code: 200,
			data: { templates: [{ template_id: 'tpl-linux', name: 'Linux' }], total: 1 }
		})
		await searchPromise

		expect(store.loading.templates).toBe(false)
		expect(store.loading.form).toBe(false)
		expect(store.selection.templates[0]?.template_id).toBe('tpl-linux')

		resolveInitial({
			success: true,
			status_code: 200,
			data: { templates: [{ template_id: 'tpl-all', name: 'All' }], total: 1 }
		})
		await initialPromise
		expect(store.loading.form).toBe(false)
		expect(store.selection.templates[0]?.template_id).toBe('tpl-linux')
	})

	it('throws when linkHostsToTemplates or unlinkHostTemplatePairs receives HTTP 200 with success: false', async () => {
		const store = useHostsStore()

		vi.spyOn(templatesApi, 'applyTemplate').mockResolvedValueOnce({
			success: false,
			status_code: 200,
			error: { title: 'Conflict', detail: 'Template conflict' }
		})
		await expect(
			store.linkHostsToTemplates(['h-1'], { template_id: ['tpl-1'] }, ['/c1'])
		).rejects.toThrow('Template conflict')
		expect(store.error).toBe('Template conflict')

		vi.spyOn(templatesApi, 'unapplyTemplate').mockResolvedValueOnce({
			success: false,
			status_code: 200,
			error: { title: 'Conflict', detail: 'Cannot unapply template' }
		})
		await expect(
			store.unlinkHostTemplatePairs(
				[{ host_id: 'h-1', template_id: 'tpl-1', keep_items: false }],
				['/c1']
			)
		).rejects.toThrow('Cannot unapply template')
		expect(store.error).toBe('Cannot unapply template')
	})
})
