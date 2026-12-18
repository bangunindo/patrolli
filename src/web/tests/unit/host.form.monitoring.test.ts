// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import hostsApi from '@/app/api/hosts.api'
import nodesApi from '@/app/api/nodes.api'
import { AutoFormAdapter } from '@/app/services/forms/auto-adapter'
import { hostHints } from '@/app/services/forms/ui-hints/host.hints'
import HostForm from '@/components/configuration/host/Form.vue'
import { useHostsStore } from '@/stores/hosts.store'
import { CreateHostRequest, UpdateHostRequest } from '@@/shared/generated/patrolliAPI.schemas.type'
import { FormMode } from '@@/shared/types/app.type'
import type { IHost } from '@@/shared/types/host.type'

vi.mock('@/app/helpers/app.helper', () => ({
	default: {
		getDefaultClusterValue: vi.fn(() => 'http://cluster-01'),
		getClusterValue: vi.fn((val?: string) => val || 'http://cluster-01')
	}
}))

vi.mock('@/app/api/hosts.api', () => ({
	default: {
		getHosts: vi.fn().mockResolvedValue({
			success: true,
			data: { hosts: [], total: 0 }
		}),
		createHost: vi.fn().mockResolvedValue({
			success: true,
			data: { host_id: '01950000-0000-7000-8000-000000000001' }
		}),
		updateHost: vi.fn().mockResolvedValue({
			success: true,
			data: { host_id: '01950000-0000-7000-8000-000000000001' }
		}),
		deleteHost: vi.fn()
	}
}))

vi.mock('@/app/api/templates.api', () => ({
	default: {
		getTemplates: vi.fn().mockResolvedValue({
			success: true,
			data: { templates: [] }
		}),
		applyTemplate: vi.fn(),
		unapplyTemplate: vi.fn()
	}
}))

vi.mock('@/app/api/nodes.api', () => ({
	default: {
		getNodes: vi.fn()
	}
}))

const ACTIVE_NODE_ID = '01950000-0000-7000-8000-000000000101'
const INACTIVE_NODE_ID = '01950000-0000-7000-8000-000000000102'
const ACTIVE_NODE_2_ID = '01950000-0000-7000-8000-000000000103'
const MISSING_NODE_ID = '01950000-0000-7000-8000-000000000199'

const mockNodes = [
	{
		node_id: ACTIVE_NODE_ID,
		name: 'node-active',
		op_status: 'active' as const,
		host_count: 2,
		is_leader: true,
		last_heartbeat: '2026-12-08T10:00:00Z',
		metadata: { endpoints: [] } as any,
		peer_node_fail_count: 0,
		peer_node_ok_count: 0,
		peer_node_warning_count: 0
	},
	{
		node_id: INACTIVE_NODE_ID,
		name: 'node-inactive',
		op_status: 'inactive' as const,
		host_count: 1,
		is_leader: false,
		last_heartbeat: '2026-12-08T10:00:00Z',
		metadata: { endpoints: [] } as any,
		peer_node_fail_count: 0,
		peer_node_ok_count: 0,
		peer_node_warning_count: 0
	}
]

const AutocompleteStub = {
	name: 'AppInputAutocomplete',
	props: ['modelValue', 'options', 'error', 'label', 'subLabelKey', 'loading', 'disabled'],
	emits: ['update:modelValue'],
	template: `
		<div class="autocomplete-stub" :data-error="error || ''">
			<span
				v-for="opt in options"
				:key="opt.value"
				:data-option-value="opt.value"
				:data-option-disabled="String(Boolean(opt.disabled))"
				:data-option-sublabel="opt.subLabel || ''"
			/>
		</div>
	`
}

function mountHostForm() {
	return mount(HostForm, {
		global: {
			stubs: {
				AppInputText: {
					props: ['modelValue', 'error'],
					emits: ['update:modelValue'],
					template: '<input class="app-input-text-stub" />'
				},
				AppInputCluster: true,
				AppInputLabel: true,
				AppInputSelect: true,
				AppInputAutocomplete: AutocompleteStub,
				ModalUnapplyTemplate: true,
				UiButton: {
					props: ['disabled', 'type'],
					emits: ['click'],
					template:
						'<button :type="type" @click="$emit(\'click\', $event)"><slot /></button>'
				},
				UiIcon: true,
				UiSwitch: true,
				UiLabel: true,
				AppInputError: true,
				ClientOnly: { template: '<div><slot /></div>' }
			}
		}
	})
}

describe('Host Form Monitoring Alignment', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
		vi.mocked(nodesApi.getNodes).mockResolvedValue({
			status_code: 200,
			success: true,
			data: { nodes: mockNodes }
		})
	})

	describe('1. Zod validation via AutoFormAdapter', () => {
		for (const [label, schema] of [
			['CreateHostRequest', CreateHostRequest],
			['UpdateHostRequest', UpdateHostRequest]
		] as const) {
			it(`${label} accepts monitoring=undefined, "auto", and sticky UUID`, () => {
				const base = { name: 'web-01', adm_status: 1, labels: {} }

				expect(AutoFormAdapter.toRequest(schema, base, hostHints).success).toBe(true)
				expect(
					AutoFormAdapter.toRequest(schema, { ...base, monitoring: 'auto' }, hostHints)
						.success
				).toBe(true)
				expect(
					AutoFormAdapter.toRequest(
						schema,
						{ ...base, monitoring: { sticky: { node_uuid: ACTIVE_NODE_ID } } },
						hostHints
					).success
				).toBe(true)
			})

			it(`${label} rejects empty sticky node_uuid with Cluster Node message`, () => {
				const res = AutoFormAdapter.toRequest(
					schema,
					{
						name: 'web-01',
						adm_status: 1,
						labels: {},
						monitoring: { sticky: { node_uuid: '' } }
					},
					hostHints
				)

				expect(res.success).toBe(false)
				if (!res.success) {
					expect(res.issues['monitoring.sticky.node_uuid']).toBe(
						'Cluster Node is required'
					)
				}
			})
		}
	})

	describe('2. Hosts Store fetchFormNodes isolation', () => {
		it('populates selection.formNodes without mutating selection.nodes', async () => {
			const store = useHostsStore()
			store.selection.nodes = [
				{
					...mockNodes[0],
					node_id: 'table-filter-node',
					name: 'table-node',
					value: 'table-filter-node',
					label: 'table-node'
				}
			]

			await store.fetchFormNodes(['http://cluster-02'])

			expect(nodesApi.getNodes).toHaveBeenCalledWith(['http://cluster-02'])
			expect(store.selection.formNodes).toHaveLength(2)
			expect(store.selection.formNodes[0].value).toBe(ACTIVE_NODE_ID)
			expect(store.selection.nodes).toHaveLength(1)
			expect(store.selection.nodes[0].node_id).toBe('table-filter-node')
		})

		it('clears stale formNodes on fetch start/failure and manages formNodesError', async () => {
			const store = useHostsStore()
			await store.fetchFormNodes(['http://cluster-01'])
			expect(store.selection.formNodes).toHaveLength(2)
			expect(store.formNodesError).toBeNull()

			let rejectPending!: (err: Error) => void
			vi.mocked(nodesApi.getNodes).mockImplementationOnce(
				() =>
					new Promise((_, reject) => {
						rejectPending = reject
					})
			)

			const pendingPromise = store.fetchFormNodes(['http://cluster-02'])
			expect(store.loading.formNodes).toBe(true)
			expect(store.selection.formNodes).toEqual([])
			expect(store.formNodesError).toBeNull()

			rejectPending(new Error('Cluster 02 unreachable'))
			await pendingPromise

			expect(store.loading.formNodes).toBe(false)
			expect(store.selection.formNodes).toEqual([])
			expect(store.formNodesError).toBe('Cluster 02 unreachable')

			await store.fetchFormNodes(['http://cluster-02'])
			expect(store.formNodesError).toBeNull()
			expect(store.selection.formNodes).toHaveLength(2)
		})
	})

	describe('3. HostForm modes and payload normalization', () => {
		it('ADD mode defaults to Auto (omits monitoring) and disables non-active nodes', async () => {
			const store = useHostsStore()
			store.toggleHostModalForm(true, FormMode.ADD, null)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const vm = wrapper.vm as any
			vm.form.name = 'new-host'
			await nextTick()

			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.createHost).toHaveBeenCalledTimes(1)
			const payload = vi.mocked(hostsApi.createHost).mock.calls[0][0]
			expect('monitoring' in payload).toBe(false)

			await wrapper.get('[data-testid="monitoring-mode-sticky"]').trigger('click')
			await nextTick()

			const activeOpt = wrapper.find(`[data-option-value="${ACTIVE_NODE_ID}"]`)
			const inactiveOpt = wrapper.find(`[data-option-value="${INACTIVE_NODE_ID}"]`)
			expect(activeOpt.attributes('data-option-disabled')).toBe('false')
			expect(inactiveOpt.attributes('data-option-disabled')).toBe('true')

			const ac = wrapper.findComponent(AutocompleteStub)
			ac.vm.$emit('update:modelValue', ACTIVE_NODE_ID)
			await nextTick()

			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.createHost).toHaveBeenCalledTimes(2)
			const stickyPayload = vi.mocked(hostsApi.createHost).mock.calls[1][0]
			expect(stickyPayload.monitoring).toEqual({ sticky: { node_uuid: ACTIVE_NODE_ID } })
		})

		it('CLONE mode always defaults to Auto even when cloning a sticky host', async () => {
			const store = useHostsStore()
			const stickyHost: IHost = {
				host_id: 'host-sticky-1',
				name: 'sticky-source',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.CLONE, stickyHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const vm = wrapper.vm as any
			expect(vm.monitoringMode).toBe('auto')

			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.createHost).toHaveBeenCalledTimes(1)
			const payload = vi.mocked(hostsApi.createHost).mock.calls[0][0]
			expect('monitoring' in payload).toBe(false)
		})

		it('UPDATE mode omits monitoring when unchanged on an inactive sticky node and shows warning', async () => {
			const store = useHostsStore()
			const stickyInactiveHost: IHost = {
				host_id: 'host-sticky-inactive',
				name: 'sticky-inactive',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: INACTIVE_NODE_ID,
				monitored_by_node_name: 'node-inactive',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, stickyInactiveHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			expect(wrapper.find('[data-testid="sticky-inactive-node-warning"]').exists()).toBe(true)

			const vm = wrapper.vm as any
			vm.form.name = 'sticky-inactive-renamed'
			await nextTick()

			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.updateHost).toHaveBeenCalledTimes(1)
			const payload = vi.mocked(hostsApi.updateHost).mock.calls[0][1]
			expect('monitoring' in payload).toBe(false)
		})

		it('UPDATE mode includes fallback disabled option when sticky node is missing from nodes list', async () => {
			const store = useHostsStore()
			const missingNodeHost: IHost = {
				host_id: 'host-sticky-missing',
				name: 'sticky-missing',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: MISSING_NODE_ID,
				monitored_by_node_name: 'node-removed',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, missingNodeHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const missingOpt = wrapper.find(`[data-option-value="${MISSING_NODE_ID}"]`)
			expect(missingOpt.exists()).toBe(true)
			expect(missingOpt.attributes('data-option-disabled')).toBe('true')
			expect(missingOpt.attributes('data-option-sublabel')).toBe('Unavailable')
		})

		it('UPDATE mode sends "auto" when switching a sticky host to Auto', async () => {
			const store = useHostsStore()
			const stickyHost: IHost = {
				host_id: 'host-sticky-2',
				name: 'sticky-host',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, stickyHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			await wrapper.get('[data-testid="monitoring-mode-auto"]').trigger('click')
			await nextTick()

			const vm = wrapper.vm as any
			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.updateHost).toHaveBeenCalledTimes(1)
			const payload = vi.mocked(hostsApi.updateHost).mock.calls[0][1]
			expect(payload.monitoring).toBe('auto')
		})

		it('UPDATE mode omits unchanged Auto', async () => {
			const store = useHostsStore()
			const autoHost: IHost = {
				host_id: 'host-auto-1',
				name: 'auto-host',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: false,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, autoHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const vm = wrapper.vm as any
			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.updateHost).toHaveBeenCalledTimes(1)
			expect('monitoring' in vi.mocked(hostsApi.updateHost).mock.calls[0][1]).toBe(false)
		})

		it('UPDATE mode sends sticky payload when switching Auto -> Sticky', async () => {
			const store = useHostsStore()
			const autoHost: IHost = {
				host_id: 'host-auto-1',
				name: 'auto-host',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: false,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, autoHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			await wrapper.get('[data-testid="monitoring-mode-sticky"]').trigger('click')
			await nextTick()

			const ac = wrapper.findComponent(AutocompleteStub)
			ac.vm.$emit('update:modelValue', ACTIVE_NODE_ID)
			await nextTick()

			const vm = wrapper.vm as any
			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.updateHost).toHaveBeenCalledTimes(1)
			expect(vi.mocked(hostsApi.updateHost).mock.calls[0][1].monitoring).toEqual({
				sticky: { node_uuid: ACTIVE_NODE_ID }
			})
		})

		it('UPDATE mode suppresses inactive warning while loading or on fetch error and allows Retry', async () => {
			let resolveNodes!: (val: any) => void
			vi.mocked(nodesApi.getNodes).mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveNodes = resolve
					})
			)

			const store = useHostsStore()
			const activeStickyHost: IHost = {
				host_id: 'host-sticky-active',
				name: 'sticky-active',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, activeStickyHost)

			const wrapper = mountHostForm()
			await nextTick()

			expect(wrapper.find('[data-testid="sticky-inactive-node-warning"]').exists()).toBe(
				false
			)
			expect(wrapper.find('[data-testid="form-nodes-error"]').exists()).toBe(false)

			resolveNodes({
				status_code: 500,
				success: false,
				error: { detail: 'Nodes endpoint unavailable', title: 'Error' }
			})
			await flushPromises()
			await nextTick()

			expect(wrapper.find('[data-testid="sticky-inactive-node-warning"]').exists()).toBe(
				false
			)
			expect(wrapper.find('[data-testid="form-nodes-error"]').text()).toContain(
				'Nodes endpoint unavailable'
			)

			vi.mocked(nodesApi.getNodes).mockResolvedValueOnce({
				status_code: 200,
				success: true,
				data: { nodes: mockNodes }
			})
			await wrapper.get('[data-testid="retry-fetch-form-nodes"]').trigger('click')
			await flushPromises()
			await nextTick()

			expect(nodesApi.getNodes).toHaveBeenCalledTimes(2)
			expect(wrapper.find('[data-testid="form-nodes-error"]').exists()).toBe(false)
			expect(wrapper.find('[data-testid="sticky-inactive-node-warning"]').exists()).toBe(
				false
			)
		})

		it('UPDATE mode sends new sticky node UUID when switching Sticky Node A -> Node B', async () => {
			vi.mocked(nodesApi.getNodes).mockResolvedValueOnce({
				status_code: 200,
				success: true,
				data: {
					nodes: [
						...mockNodes,
						{
							node_id: ACTIVE_NODE_2_ID,
							name: 'node-active-2',
							op_status: 'active' as const,
							host_count: 0,
							is_leader: false,
							last_heartbeat: '2026-12-08T10:00:00Z',
							metadata: { endpoints: [] } as any,
							peer_node_fail_count: 0,
							peer_node_ok_count: 0,
							peer_node_warning_count: 0
						}
					]
				}
			})

			const store = useHostsStore()
			const stickyHost: IHost = {
				host_id: 'host-sticky-switch',
				name: 'sticky-switch',
				adm_status: 1,
				labels: {},
				last_updated: '2026-12-08T10:00:00Z',
				monitored_by: ACTIVE_NODE_ID,
				monitored_by_node_name: 'node-active',
				sticky_monitored_by: true,
				templates: []
			}
			store.toggleHostModalForm(true, FormMode.UPDATE, stickyHost)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const ac = wrapper.findComponent(AutocompleteStub)
			ac.vm.$emit('update:modelValue', ACTIVE_NODE_2_ID)
			await nextTick()

			const vm = wrapper.vm as any
			vm.triggerSubmit()
			await flushPromises()

			expect(hostsApi.updateHost).toHaveBeenCalledTimes(1)
			expect(vi.mocked(hostsApi.updateHost).mock.calls[0][1].monitoring).toEqual({
				sticky: { node_uuid: ACTIVE_NODE_2_ID }
			})
		})

		it('ADD mode blocks submit and displays Cluster Node error when Sticky has no node selected', async () => {
			const store = useHostsStore()
			store.toggleHostModalForm(true, FormMode.ADD, null)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			const vm = wrapper.vm as any
			vm.form.name = 'sticky-no-node'
			await wrapper.get('[data-testid="monitoring-mode-sticky"]').trigger('click')
			await nextTick()

			vm.triggerSubmit()
			await flushPromises()
			await nextTick()

			expect(hostsApi.createHost).not.toHaveBeenCalled()
			const ac = wrapper.findComponent(AutocompleteStub)
			expect(ac.attributes('data-error')).toBe('Cluster Node is required')
		})

		it('resets stickyNodeUuid and re-fetches formNodes when selectedCluster changes', async () => {
			const store = useHostsStore()
			store.toggleHostModalForm(true, FormMode.ADD, null)

			const wrapper = mountHostForm()
			await flushPromises()
			await nextTick()

			await wrapper.get('[data-testid="monitoring-mode-sticky"]').trigger('click')
			await nextTick()

			const ac = wrapper.findComponent(AutocompleteStub)
			ac.vm.$emit('update:modelValue', ACTIVE_NODE_ID)
			await nextTick()

			const vm = wrapper.vm as any
			expect(vm.stickyNodeUuid).toBe(ACTIVE_NODE_ID)

			vm.selectedCluster = 'http://cluster-02'
			await flushPromises()
			await nextTick()

			expect(vm.stickyNodeUuid).toBe('')
			expect(vm.form.monitoring).toEqual({ sticky: { node_uuid: '' } })
			expect(nodesApi.getNodes).toHaveBeenLastCalledWith(['http://cluster-02'])
		})
	})
})
