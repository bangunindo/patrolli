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
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppTable from '@/components/app/AppTable.vue'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus from '@/components/app/AppModalBulkStatus.vue'
import ModalBulkTemplates from '@/components/configuration/host/ModalBulkTemplates.vue'
import HostTable from '@/components/configuration/host/Table.vue'
import { useHostsStore } from '@/stores/hosts.store'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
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

describe('Hosts Bulk Modals', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	const mountHostTable = async () => {
		const wrapper = mount(HostTable, {
			global: {
				plugins: [pinia],
				stubs: {
					...dialogStubs,
					AppTable: {
						props: ['selected', 'selectionKey', 'data'],
						emits: ['update:selected', 'update:page'],
						template: '<div class="app-table-stub" />'
					}
				}
			}
		})
		await flushPromises()
		return wrapper
	}

	const mountBulkTemplatesModal = (hosts: IHost[], showModal = true) =>
		mount(ModalBulkTemplates, {
			props: { showModal, hosts },
			global: {
				plugins: [pinia],
				stubs: dialogStubs
			}
		})

	const clickBarButton = async (wrapper: ReturnType<typeof mount>, label: string) => {
		const btn = wrapper
			.findComponent(AppBulkActionBar)
			.findAll('button')
			.find((b) => b.text().trim() === label)
		await btn!.trigger('click')
		await flushPromises()
	}

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
		vi.clearAllMocks()
	})

	it('AppModalBulkStatus disables radio inputs while loading', () => {
		const wrapper = mount(AppModalBulkStatus, {
			props: {
				showModal: true,
				selectedCount: 3,
				loading: true,
				progressText: 'Updating 1 / 3...'
			},
			global: { stubs: dialogStubs }
		})
		const radios = wrapper.findAll('input[type="radio"]')
		expect(radios).toHaveLength(2)
		radios.forEach((radio) => {
			expect((radio.element as HTMLInputElement).disabled).toBe(true)
		})
	})

	it('ModalBulkTemplates links and unlinks templates grouped by cluster_url and filters unlink pairs per host', async () => {
		const store = useHostsStore()
		const linkSpy = vi
			.spyOn(store, 'linkHostsToTemplates')
			.mockResolvedValue(undefined as never)
		const unlinkPairsSpy = vi
			.spyOn(store, 'unlinkHostTemplatePairs')
			.mockResolvedValue(undefined as never)
		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: { templates: [], total: 0 }
		})

		const h1 = makeHost({
			host_id: 'h-1',
			cluster_url: '/c1',
			templates: [{ template_id: 'tpl-1', name: 'Linux' } as any]
		})
		const h2 = makeHost({
			host_id: 'h-2',
			cluster_url: '/c2',
			templates: [{ template_id: 'tpl-1', name: 'Linux' } as any]
		})
		const h3 = makeHost({ host_id: 'h-3', cluster_url: '/c2', templates: [] })

		const wrapper = mountBulkTemplatesModal([h1, h2, h3], false)
		await wrapper.setProps({ showModal: true })
		await flushPromises()

		wrapper.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['::tpl-2'])
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(linkSpy).toHaveBeenCalledWith(['h-1'], { template_id: ['tpl-2'] }, ['/c1'], {
			skipRefresh: true,
			suppressToasts: true,
			timeout: BULK_REQUEST_TIMEOUT_MS
		})
		expect(linkSpy).toHaveBeenCalledWith(['h-2', 'h-3'], { template_id: ['tpl-2'] }, ['/c2'], {
			skipRefresh: true,
			suppressToasts: true,
			timeout: BULK_REQUEST_TIMEOUT_MS
		})
		expect(mockToast.success).toHaveBeenCalledWith('Templates linked successfully')
		expect(wrapper.emitted('success')).toBeTruthy()
		expect(wrapper.emitted('dismiss')).toBeFalsy()

		await wrapper.setProps({ showModal: false })
		await wrapper.setProps({ showModal: true })
		await flushPromises()

		for (const checkbox of wrapper.findAll('input[type="checkbox"]')) {
			await checkbox.setValue(true)
		}
		await flushPromises()
		await wrapper.find('[data-testid="bulk-unlink-templates-submit"]').trigger('click')
		await flushPromises()

		expect(unlinkPairsSpy).toHaveBeenCalledWith(
			[{ host_id: 'h-1', template_id: 'tpl-1', keep_items: false }],
			['/c1'],
			{ suppressToasts: true, timeout: BULK_REQUEST_TIMEOUT_MS }
		)
		expect(unlinkPairsSpy).toHaveBeenCalledWith(
			[{ host_id: 'h-2', template_id: 'tpl-1', keep_items: false }],
			['/c2'],
			{ suppressToasts: true, timeout: BULK_REQUEST_TIMEOUT_MS }
		)
		expect(mockToast.success).toHaveBeenCalledWith('Templates unlinked successfully')
	})

	it('ModalBulkTemplates annotates multi-cluster options, warns on skipped clusters, and isolates identical template_ids per cluster', async () => {
		const store = useHostsStore()
		const linkSpy = vi
			.spyOn(store, 'linkHostsToTemplates')
			.mockResolvedValue(undefined as never)
		const unlinkPairsSpy = vi
			.spyOn(store, 'unlinkHostTemplatePairs')
			.mockResolvedValue(undefined as never)
		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: {
				templates: [
					{
						template_id: 'tpl-shared',
						name: 'Linux',
						cluster_url: '/c1',
						cluster_name: 'Cluster 1'
					},
					{
						template_id: 'tpl-shared',
						name: 'Linux',
						cluster_url: '/c2',
						cluster_name: 'Cluster 2'
					}
				] as any,
				total: 2
			}
		})

		const h1 = makeHost({
			host_id: 'h-1',
			cluster_url: '/c1',
			cluster_name: 'Cluster 1',
			templates: [{ template_id: 'tpl-shared', name: 'Linux' } as any]
		})
		const h2 = makeHost({
			host_id: 'h-2',
			cluster_url: '/c2',
			cluster_name: 'Cluster 2',
			templates: [{ template_id: 'tpl-shared', name: 'Linux' } as any]
		})

		const wrapper = mountBulkTemplatesModal([h1, h2], false)
		await wrapper.setProps({ showModal: true })
		await flushPromises()

		expect(wrapper.findComponent(AppInputAutocomplete).props('options')).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					value: '/c1::tpl-shared',
					label: 'Linux (Cluster 1)'
				}),
				expect.objectContaining({
					value: '/c2::tpl-shared',
					label: 'Linux (Cluster 2)'
				})
			])
		)
		expect(wrapper.text()).toContain('Linux (Cluster 1)')
		expect(wrapper.text()).toContain('Linux (Cluster 2)')

		wrapper
			.findComponent(AppInputAutocomplete)
			.vm.$emit('update:modelValue', ['/c1::tpl-shared'])
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(linkSpy).toHaveBeenCalledTimes(1)
		expect(linkSpy).toHaveBeenCalledWith(['h-1'], { template_id: ['tpl-shared'] }, ['/c1'], {
			skipRefresh: true,
			suppressToasts: true,
			timeout: BULK_REQUEST_TIMEOUT_MS
		})
		expect(mockToast.warning).toHaveBeenCalledWith(
			'Templates linked for 1 host(s); 1 host(s) in other cluster(s) skipped'
		)
		expect(wrapper.emitted('success')).toHaveLength(1)

		await wrapper.setProps({ showModal: false })
		await wrapper.setProps({ showModal: true })
		await flushPromises()

		const reopenCheckboxes = wrapper.findAll('input[type="checkbox"]')
		expect(reopenCheckboxes).toHaveLength(2)
		await reopenCheckboxes[1]!.setValue(true)
		await flushPromises()
		await wrapper.find('[data-testid="bulk-unlink-templates-submit"]').trigger('click')
		await flushPromises()

		expect(unlinkPairsSpy).toHaveBeenCalledTimes(1)
		expect(unlinkPairsSpy).toHaveBeenCalledWith(
			[{ host_id: 'h-2', template_id: 'tpl-shared', keep_items: false }],
			['/c2'],
			{ suppressToasts: true, timeout: BULK_REQUEST_TIMEOUT_MS }
		)
	})

	it('ModalBulkTemplates includes skipped host count in partial-failure warning when linking across clusters', async () => {
		const store = useHostsStore()
		const c1Hosts = Array.from({ length: 55 }, (_, i) =>
			makeHost({
				host_id: `h-${i + 1}`,
				name: `host-${i + 1}`,
				cluster_url: '/c1',
				cluster_name: 'Cluster 1'
			})
		)
		const c2Host = makeHost({
			host_id: 'h-c2',
			name: 'host-c2',
			cluster_url: '/c2',
			cluster_name: 'Cluster 2'
		})

		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: {
				templates: [
					{
						template_id: 'tpl-c1',
						name: 'Linux',
						cluster_url: '/c1',
						cluster_name: 'Cluster 1'
					} as any
				],
				total: 1
			}
		})

		const linkSpy = vi
			.spyOn(store, 'linkHostsToTemplates')
			.mockResolvedValueOnce({ success: true } as any)
			.mockRejectedValueOnce(new Error('Batch 2 failed'))

		const wrapper = mountBulkTemplatesModal([...c1Hosts, c2Host], true)
		await flushPromises()

		wrapper.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['/c1::tpl-c1'])
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(linkSpy).toHaveBeenCalledTimes(2)
		expect(mockToast.warning).toHaveBeenCalledWith(
			'Templates linked for 50 host(s); 5 failed; 1 host(s) in other cluster(s) skipped: Batch 2 failed'
		)
		expect(wrapper.emitted('refresh')?.[0]?.[0]).toHaveLength(5)
	})

	it('ModalBulkTemplates warns on mismatched cluster templates, disables inputs while loading, and extracts AxiosResponse errors', async () => {
		const store = useHostsStore()
		let resolveLink!: () => void
		const linkSpy = vi.spyOn(store, 'linkHostsToTemplates').mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveLink = () => resolve(undefined as never)
				})
		)
		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: {
				templates: [
					{
						template_id: 'tpl-other',
						name: 'Other',
						cluster_url: '/other',
						cluster_name: 'Other'
					} as any,
					{
						template_id: 'tpl-c1',
						name: 'Valid',
						cluster_url: '/c1',
						cluster_name: 'C1'
					} as any
				],
				total: 2
			}
		})

		const h1 = makeHost({
			host_id: 'h-1',
			cluster_url: '/c1',
			templates: [{ template_id: 'tpl-attached', name: 'Attached' } as any]
		})
		const wrapper = mountBulkTemplatesModal([h1], false)
		await wrapper.setProps({ showModal: true })
		await flushPromises()

		wrapper
			.findComponent(AppInputAutocomplete)
			.vm.$emit('update:modelValue', ['/other::tpl-other'])
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()
		expect(linkSpy).not.toHaveBeenCalled()
		expect(mockToast.warning).toHaveBeenCalledWith(
			'No selected templates belong to the target host clusters'
		)

		wrapper.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['/c1::tpl-c1'])
		await flushPromises()
		const checkbox = wrapper.find('input[type="checkbox"]')
		await checkbox.setValue(true)
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(wrapper.find('.app-input-autocomplete-stub').attributes('data-disabled')).toBe(
			'true'
		)
		expect((checkbox.element as HTMLInputElement).disabled).toBe(true)
		wrapper.findAll('input[type="radio"]').forEach((radio) => {
			expect((radio.element as HTMLInputElement).disabled).toBe(true)
		})
		resolveLink()
		await flushPromises()

		// AxiosResponse-shaped rejection extracts data.error.detail
		vi.mocked(hostsApi.bulkUpdateHosts).mockRejectedValueOnce({
			status: 401,
			data: { error: { title: 'Unauthorized', detail: 'Session expired on cluster' } }
		})
		const statusRes = await store.bulkUpdateHostStatus([h1], 0)
		expect(statusRes.failed).toEqual([{ item: h1, error: 'Session expired on cluster' }])

		linkSpy.mockRestore()
		vi.spyOn(templatesApi, 'applyTemplate').mockRejectedValueOnce({
			status: 422,
			data: { error: { title: 'Validation Error', detail: 'Template incompatible' } }
		})
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()
		expect(mockToast.error).toHaveBeenCalledWith('Template incompatible')
	})

	it('ModalBulkTemplates handles total error, emits refresh instead of fetchHosts on partial failure, and narrows retry to failed cluster', async () => {
		const h1 = makeHost({ host_id: 'h-1', name: 'host-1', cluster_url: '/c1' })
		const h2 = makeHost({ host_id: 'h-2', name: 'host-2', cluster_url: '/c2' })
		vi.mocked(hostsApi.getHosts).mockResolvedValue(mockHostsPage([h1, h2], 2))
		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: {
				templates: [{ template_id: 'tpl-1', name: 'Linux' } as any],
				total: 1
			}
		})

		const store = useHostsStore()
		const fetchSpy = vi.spyOn(store, 'fetchHosts')
		const applySpy = vi
			.spyOn(templatesApi, 'applyTemplate')
			.mockRejectedValueOnce(new Error('Link failed'))
			.mockResolvedValueOnce(null)
			.mockRejectedValueOnce(new Error('Cluster 2 unreachable'))
			.mockResolvedValueOnce(null)

		// 1. Standalone modal total failure
		const standalone = mountBulkTemplatesModal([h1])
		await flushPromises()
		standalone.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['::tpl-1'])
		await flushPromises()
		await standalone.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()
		expect(mockToast.error).toHaveBeenCalledWith('Link failed')
		expect(standalone.emitted('success')).toBeFalsy()

		// 2. HostTable integration: partial failure emits refresh -> HostTable narrows to /c2 -> retry succeeds
		const wrapper = await mountHostTable()
		wrapper.findComponent(AppTable).vm.$emit('update:selected', [h1, h2])
		await flushPromises()
		await clickBarButton(wrapper, 'Link template')

		const modal = wrapper.findComponent(ModalBulkTemplates)
		expect(modal.props('showModal')).toBe(true)
		modal.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['::tpl-1'])
		await flushPromises()

		fetchSpy.mockClear()
		await modal.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(mockToast.warning).toHaveBeenCalled()
		expect(modal.emitted('refresh')).toBeTruthy()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(modal.props('hosts')).toEqual([h2])
		expect(wrapper.find('[data-testid="host-bulk-action-bar"]').text()).toContain(
			'1 host selected'
		)

		await modal.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(applySpy).toHaveBeenCalledTimes(4)
		expect(applySpy.mock.calls[3]?.[0]).toEqual({
			host_ids: ['h-2'],
			template_ids: ['tpl-1']
		})
		expect(applySpy.mock.calls[3]?.[1]).toEqual(['/c2'])
		expect(modal.props('showModal')).toBe(false)
	})

	it('ModalBulkTemplates chunks link and unlink in batches of 50 with fail-fast per cluster and progress text', async () => {
		const store = useHostsStore()
		const hosts = Array.from({ length: 120 }, (_, i) =>
			makeHost({
				host_id: `h-${i}`,
				cluster_url: '/c1',
				templates: [{ template_id: 'tpl-1', name: 'Linux' } as any]
			})
		)
		vi.spyOn(templatesApi, 'getTemplates').mockResolvedValue({
			success: true,
			status_code: 200,
			data: { templates: [], total: 0 }
		})

		const linkSpy = vi
			.spyOn(store, 'linkHostsToTemplates')
			.mockResolvedValueOnce({ success: true } as any)
			.mockRejectedValueOnce(new Error('Batch 2 timeout'))

		const wrapper = mountBulkTemplatesModal(hosts)
		await flushPromises()

		wrapper.findComponent(AppInputAutocomplete).vm.$emit('update:modelValue', ['/c1::tpl-2'])
		await flushPromises()
		await wrapper.find('[data-testid="bulk-link-templates-submit"]').trigger('click')
		await flushPromises()

		expect(linkSpy).toHaveBeenCalledTimes(2)
		expect(linkSpy.mock.calls[0]?.[0]).toHaveLength(50)
		expect(linkSpy.mock.calls[1]?.[0]).toHaveLength(50)
		expect(mockToast.warning).toHaveBeenCalledWith(
			'Templates linked for 50 host(s); 70 failed: Batch 2 timeout'
		)
		const refreshEmits = wrapper.emitted('refresh')
		expect(refreshEmits?.[0]?.[0]).toHaveLength(70)
		expect((refreshEmits?.[0]?.[0] as IHost[])[0]?.host_id).toBe('h-50')

		const unlinkSpy = vi
			.spyOn(store, 'unlinkHostTemplatePairs')
			.mockResolvedValue({ success: true } as any)
		await wrapper.setProps({ hosts: hosts.slice(0, 60) })
		await flushPromises()

		await wrapper.find('input[type="checkbox"]').setValue(true)
		await flushPromises()
		await wrapper.find('[data-testid="bulk-unlink-templates-submit"]').trigger('click')
		await flushPromises()

		expect(unlinkSpy).toHaveBeenCalledTimes(2)
		expect(unlinkSpy.mock.calls[0]?.[0]).toHaveLength(50)
		expect(unlinkSpy.mock.calls[1]?.[0]).toHaveLength(10)
		expect(mockToast.success).toHaveBeenCalledWith('Templates unlinked successfully')
	})

	it('ModalBulkTemplates supports remote template search and prunes out-of-scope options/selections on partial failure', async () => {
		const store = useHostsStore()
		const fetchTemplatesSpy = vi.spyOn(store, 'fetchTemplates').mockResolvedValue(undefined)
		store.selection.templates = [
			{
				template_id: 'tpl-1',
				name: 'Alpha Tpl',
				cluster_url: '/c1',
				cluster_name: 'C1',
				value: 'tpl-1',
				label: 'Alpha Tpl'
			} as any,
			{
				template_id: 'tpl-2',
				name: 'Beta Tpl',
				cluster_url: '/c2',
				cluster_name: 'C2',
				value: 'tpl-2',
				label: 'Beta Tpl'
			} as any
		]

		const h1 = makeHost({ host_id: 'h-1', cluster_url: '/c1', cluster_name: 'C1' })
		const h2 = makeHost({ host_id: 'h-2', cluster_url: '/c2', cluster_name: 'C2' })
		const wrapper = mountBulkTemplatesModal([h1, h2])
		await flushPromises()

		const autocomplete = wrapper.findComponent(AppInputAutocomplete)
		expect(autocomplete.props('options')).toHaveLength(2)

		autocomplete.vm.$emit('search', 'linux')
		await flushPromises()
		expect(fetchTemplatesSpy).toHaveBeenLastCalledWith(['/c1', '/c2'], 'linux')

		autocomplete.vm.$emit('update:modelValue', ['/c1::tpl-1', '/c2::tpl-2'])
		await flushPromises()

		await wrapper.setProps({ hosts: [h2] })
		await flushPromises()

		expect(autocomplete.props('options')).toHaveLength(1)
		expect(autocomplete.props('options')[0].value).toBe('/c2::tpl-2')
		expect(autocomplete.props('modelValue')).toEqual(['/c2::tpl-2'])
	})
})
