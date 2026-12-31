// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/string.prototype'
import '@/prototypes/array.prototype'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import hostsApi from '@/app/api/hosts.api'
import itemsApi from '@/app/api/items.api'
import pipelinesApi from '@/app/api/pipelines.api'
import ModalBulkExecuteNow from '@/components/configuration/items/ModalBulkExecuteNow.vue'
import SourceNodePanel from '@/components/pipeline/builder/SourceNodePanel.vue'
import EdgeItemsModal from '@/components/pipeline/builder/modals/EdgeItemsModal.vue'
import UpdateHostListModal from '@/components/pipeline/builder/modals/UpdateHostListModal.vue'
import { useItemsStore } from '@/stores/items.store'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import { usePipelinePermissionStore } from '@/stores/pipeline-permission.store'

const makeHost = (n: number) => ({
	host_id: `host-${n}`,
	name: `server-${String(n).padStart(4, '0')}`,
	adm_status: n % 2
})

const stubs = {
	UiIcon: { template: '<i />' },
	DialogPortal: { template: '<div><slot /></div>' },
	Teleport: { template: '<div><slot /></div>' },
	AppInputSelect: {
		props: ['modelValue', 'options'],
		emits: ['update:modelValue'],
		template:
			'<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>'
	}
}

let wrapper: VueWrapper<any> | undefined

beforeEach(() => {
	setActivePinia(createPinia())
	vi.restoreAllMocks()
	vi.spyOn(pipelinesApi, 'getPipelineInvitations').mockResolvedValue({
		success: true,
		data: { invitations: [] }
	} as any)
	vi.spyOn(itemsApi, 'getItems').mockResolvedValue({
		success: true,
		data: { items: [], total: 0 }
	} as any)
})

afterEach(() => {
	wrapper?.unmount()
	wrapper = undefined
	vi.useRealTimers()
})

/** Answers like the server: filters by ID, name and status, then pages. */
function mockHosts(count: number) {
	const all = Array.from({ length: count }, (_, i) => makeHost(i + 1))
	return vi.spyOn(hostsApi, 'getHosts').mockImplementation(async (query: any = {}) => {
		const matches = all.filter(
			(h) =>
				(!query.host_ids || query.host_ids.includes(h.host_id)) &&
				(!query.name || h.name.includes(query.name)) &&
				(query.adm_status === undefined || h.adm_status === query.adm_status)
		)
		const offset = query.offset ?? 0
		return {
			success: true,
			data: { hosts: matches.slice(offset, offset + query.limit), total: matches.length }
		} as any
	})
}

function seedStore(hostCount: number) {
	const store = usePipelineBuildStore()
	store.pipelineId = 'pipe-1'
	store.pipelineDetail = {
		pipeline_id: 'pipe-1',
		name: 'Pipeline',
		adm_status: 1,
		last_updated: '2026-12-01T00:00:00Z',
		host_ids: Array.from({ length: hostCount }, (_, i) => `host-${i + 1}`),
		sink_ids: [],
		canvases: []
	} as any
	return store
}

const button = (text: string) => wrapper!.findAll('button').find((b) => b.text() === text)!
const rowTexts = (testId = 'host-row') =>
	wrapper!.findAll(`[data-testid="${testId}"]`).map((r) => r.text())

async function openHostList() {
	const store = usePipelineBuildStore()
	wrapper = mount(UpdateHostListModal, { attachTo: document.body, global: { stubs } })
	await store.openHostSelectorModal()
	await flushPromises()
	return store
}

async function openTab(name: string) {
	await wrapper!
		.findAll('[role="tab"]')
		.find((t) => t.text() === name)!
		.trigger('mousedown', { button: 0 })
	await flushPromises()
}

describe('ensurePipelineHostsLoaded', () => {
	it('loads every pipeline host, even while a selector search runs', async () => {
		mockHosts(450)
		const store = seedStore(450)

		const load = store.ensurePipelineHostsLoaded()
		await store.searchSelectorHosts('nothing')
		await load

		expect(store.hostById.size).toBe(450)
		expect(store.loadingResources.pipelineHosts).toBe(false)
	})

	it('keeps the status filter when more hosts are loaded', async () => {
		const getHosts = mockHosts(400)
		const store = seedStore(1)

		await store.searchSelectorHosts('', 1)
		await store.loadMoreSelectorHosts()

		expect(getHosts).toHaveBeenLastCalledWith(
			{ adm_status: 1, limit: 100, offset: 100 },
			undefined
		)
		expect(store.availableHosts.every((h: any) => h.adm_status === 1)).toBe(true)
	})
})

describe('UpdateHostListModal', () => {
	it('starts on a read-only list that finds hosts after the 200th', async () => {
		mockHosts(300)
		seedStore(300)
		await openHostList()

		expect(wrapper!.find('[role="checkbox"]').exists()).toBe(false)
		await wrapper!.find('input').setValue('server-0250')
		expect(rowTexts()).toHaveLength(1)

		await wrapper!.find('[data-testid="host-row"]').trigger('click')
		expect(wrapper!.text()).toContain('Read One Host')
	})

	it('removes only the confirmed hosts', async () => {
		mockHosts(5)
		const store = seedStore(3)
		const update = vi.spyOn(pipelinesApi, 'updatePipeline').mockResolvedValue({
			success: true,
			data: { ...store.pipelineDetail, host_ids: ['host-1', 'host-3'] }
		} as any)
		await openHostList()
		await openTab('Remove Hosts')

		expect(rowTexts()).toHaveLength(3)
		await wrapper!.findAll('[data-testid="host-row"]')[1]!.trigger('click')
		await wrapper!.find('[data-testid="review-hosts"]').trigger('click')

		expect(rowTexts('confirm-host-row')).toEqual(['server-0002'])
		expect(update).not.toHaveBeenCalled()

		await wrapper!.find('[data-testid="confirm-hosts-apply"]').trigger('click')
		await flushPromises()
		expect(update.mock.calls[0]![1].host_ids).toEqual(['host-1', 'host-3'])
		expect(store.hostSelectorModalOpen).toBe(false)
	})

	it('does not allow removing every host', async () => {
		mockHosts(2)
		seedStore(2)
		await openHostList()
		await openTab('Remove Hosts')
		await button('Select All').trigger('click')

		expect(wrapper!.text()).toContain('At least one host must stay in the pipeline.')
		expect(wrapper!.find('[data-testid="review-hosts"]').attributes('disabled')).toBeDefined()
	})

	it('lists only unselected hosts to add, even when they are not on the first pages', async () => {
		mockHosts(253)
		const store = seedStore(250)
		const update = vi.spyOn(pipelinesApi, 'updatePipeline').mockResolvedValue({
			success: true,
			data: store.pipelineDetail
		} as any)
		await openHostList()
		await openTab('Add Hosts')
		await flushPromises()

		expect(rowTexts().map((t) => t.slice(0, 11))).toEqual([
			'server-0251',
			'server-0252',
			'server-0253'
		])

		await button('Select All').trigger('click')
		await flushPromises()
		await wrapper!.find('[data-testid="review-hosts"]').trigger('click')
		expect(rowTexts('confirm-host-row')).toHaveLength(3)
		await wrapper!.find('[data-testid="confirm-hosts-apply"]').trigger('click')
		await flushPromises()

		const sent = update.mock.calls[0]![1].host_ids!
		expect(sent).toHaveLength(253)
		expect(sent.slice(-3)).toEqual(['host-251', 'host-252', 'host-253'])
	})

	it('stops loading by itself after a page fails', async () => {
		const getHosts = mockHosts(500)
		seedStore(400)
		await openHostList()
		getHosts.mockClear()
		const answer = getHosts.getMockImplementation()!
		getHosts.mockImplementation(async (query: any) => {
			if (query.offset) throw new Error('offline')
			return answer(query)
		})
		vi.spyOn(console, 'error').mockImplementation(() => {})
		await openTab('Add Hosts')
		await flushPromises()

		// The first page, then one failed attempt at the second.
		expect(getHosts).toHaveBeenCalledTimes(2)
		expect(button('Load more')).toBeDefined()
	})

	it('loads the hosts again on the Add tab when loading them failed on open', async () => {
		const getHosts = mockHosts(5)
		seedStore(3)
		vi.spyOn(console, 'error').mockImplementation(() => {})
		getHosts.mockRejectedValueOnce(new Error('offline'))
		await openHostList()
		await openTab('Add Hosts')

		expect(rowTexts()).toHaveLength(2)
	})

	it('drops the selection when the tab changes', async () => {
		mockHosts(5)
		seedStore(3)
		await openHostList()
		await openTab('Remove Hosts')
		await wrapper!.find('[data-testid="host-row"]').trigger('click')
		expect(wrapper!.text()).toContain('1 hosts selected to remove')

		await openTab('Add Hosts')
		await openTab('Remove Hosts')
		expect(wrapper!.text()).toContain('0 hosts selected to remove')
	})

	it('keeps the selection when the "in use" warning is cancelled', async () => {
		mockHosts(3)
		const store = seedStore(3)
		const update = vi.spyOn(pipelinesApi, 'updatePipeline').mockRejectedValue({
			status: 409,
			data: { error: { data: { item_count: 2, node_ids: [] } } }
		})
		await openHostList()
		await openTab('Remove Hosts')
		await wrapper!.find('[data-testid="host-row"]').trigger('click')
		await wrapper!.find('[data-testid="review-hosts"]').trigger('click')
		await wrapper!.find('[data-testid="confirm-hosts-apply"]').trigger('click')
		await flushPromises()

		expect(update).toHaveBeenCalledTimes(1)
		expect(store.subsetConfirmation.isOpen).toBe(true)
		expect(
			wrapper!.findAllComponents({ name: 'DialogRoot' }).some((d) => d.props('open'))
		).toBe(false)

		store.cancelSubsetConfirmation()
		await flushPromises()
		expect(wrapper!.text()).toContain('1 hosts selected to remove')
		expect(wrapper!.find('[data-testid="confirm-hosts"]').exists()).toBe(false)
	})
})

describe('source items', () => {
	const items = [
		{ item_id: 'item-1', host_id: 'host-1', name: 'CPU', type: 'snmp', adm_status: 1 },
		{ item_id: 'item-2', host_id: 'host-2', name: 'Ping', type: 'icmp', adm_status: 1 },
		{ item_id: 'item-3', host_id: 'host-2', name: 'Trap', type: 'snmp', adm_status: 0 }
	]

	function mountPanel() {
		mockHosts(2)
		const store = seedStore(2)
		store.pipelineItems = items
		wrapper = mount(SourceNodePanel, { attachTo: document.body, global: { stubs } })
		return store
	}

	it('filters items and opens the detail on a row click', async () => {
		mountPanel()
		const getItem = vi
			.spyOn(itemsApi, 'getItemById')
			.mockResolvedValue({ success: true, data: items[0] } as any)
		await wrapper!.find('[data-testid="source-items"] button').trigger('click')
		await flushPromises()

		const [, typeSelect, statusSelect] = wrapper!.findAll('select')
		await typeSelect!.setValue('snmp')
		expect(rowTexts('source-item-row')).toHaveLength(2)
		await statusSelect!.setValue('active')
		expect(rowTexts('source-item-row')).toHaveLength(1)

		await wrapper!.find('[data-testid="source-item-row"]').trigger('click')
		await flushPromises()
		expect(getItem).toHaveBeenCalledWith('item-1', undefined)
		expect(wrapper!.text()).toContain('Read One Item')
	})

	it('selects items instead of opening them in selection mode', async () => {
		mountPanel()
		const getItem = vi.spyOn(itemsApi, 'getItemById')
		await wrapper!.find('[data-testid="source-items"] button').trigger('click')
		await button('Select').trigger('click')
		await wrapper!.findAll('[data-testid="source-item-row"]')[1]!.trigger('click')
		await button('Execute Now (1)').trigger('click')
		await flushPromises()

		expect(getItem).not.toHaveBeenCalled()
		expect(wrapper!.text()).toContain('Execute Items Now')
	})

	it('opens the detail from the item selector without changing the connection', async () => {
		mockHosts(2)
		const store = seedStore(2)
		store.pipelineItems = items
		store.edges = [{ id: 'edge-1', data: { selectedItemIds: ['item-2'] } }] as any
		store.edgeItemModal = { isOpen: true, edgeId: 'edge-1' }
		vi.spyOn(itemsApi, 'getItemById').mockResolvedValue({
			success: true,
			data: items[0]
		} as any)
		wrapper = mount(EdgeItemsModal, { attachTo: document.body, global: { stubs } })

		await wrapper.find('[data-testid="edge-item-row"]').trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('Read One Item')
		expect(wrapper.text()).toContain('1 items selected')
	})
})

describe('viewer', () => {
	beforeEach(() => {
		const permissionStore = usePipelinePermissionStore()
		vi.spyOn(permissionStore, 'permissionsFor').mockReturnValue({
			canEdit: false,
			canManageHostsSinks: false
		} as any)
		mockHosts(1)
	})

	it('cannot open the host update from the source panel', async () => {
		seedStore(1)
		wrapper = mount(SourceNodePanel, { attachTo: document.body, global: { stubs } })
		await wrapper.find('[data-testid="source-hosts"] button').trigger('click')
		await flushPromises()

		expect(rowTexts('source-host-row')).toHaveLength(1)
		expect(button('Update Host List')).toBeUndefined()
	})

	it('cannot change the items of a connection', async () => {
		const store = seedStore(1)
		store.pipelineItems = [{ item_id: 'item-1', host_id: 'host-1', name: 'CPU' }]
		store.edges = [{ id: 'edge-1', data: { selectedItemIds: ['item-1'] } }] as any
		store.edgeItemModal = { isOpen: true, edgeId: 'edge-1' }
		wrapper = mount(EdgeItemsModal, { attachTo: document.body, global: { stubs } })

		await wrapper.find('[data-testid="edge-item-check"]').trigger('click')
		expect(wrapper.text()).toContain('1 items selected')
	})
})

describe('bulk execute', () => {
	const makeItems = (count: number) =>
		Array.from({ length: count }, (_, i) => ({
			item_id: `item-${i}`,
			host_id: 'host-1',
			name: `Item ${i}`,
			type: 'snmp',
			adm_status: 1
		})) as any[]

	it('sends at most five requests at once', async () => {
		let running = 0
		let peak = 0
		vi.spyOn(itemsApi, 'executeNow').mockImplementation(async () => {
			peak = Math.max(peak, ++running)
			await Promise.resolve()
			running--
			return { success: true, status_code: 202 } as any
		})
		const results = await useItemsStore().executeItemsNow(makeItems(20))
		expect(results).toHaveLength(20)
		expect(peak).toBe(5)
	})

	it('stops sending after a 403', async () => {
		const execute = vi.spyOn(itemsApi, 'executeNow').mockRejectedValue({ status: 403 })
		await useItemsStore().executeItemsNow(makeItems(50))
		expect(execute).toHaveBeenCalledTimes(5)
	})

	it('skips items that cannot run and reports each result', async () => {
		const [ok, busy, inactive, listener] = makeItems(4)
		inactive.adm_status = 0
		listener.type = 'syslog_listener'
		const execute = vi.spyOn(itemsApi, 'executeNow').mockImplementation(async (id: string) => {
			if (id === busy.item_id) throw { status: 409 }
			return { success: true, status_code: 202 } as any
		})
		wrapper = mount(ModalBulkExecuteNow, {
			attachTo: document.body,
			props: { showModal: true, items: [ok, busy, inactive, listener] },
			global: { stubs }
		})
		await button('Execute Now (2)').trigger('click')
		await flushPromises()

		expect(execute.mock.calls.map((c) => c[0])).toEqual([ok.item_id, busy.item_id])
		expect(wrapper.text()).toContain('1 scheduled, 1 not scheduled, 2 skipped')
		expect(wrapper.text()).toContain('Item is already running')
		expect(wrapper.text()).toContain('Inactive items cannot be executed manually.')
	})
})
