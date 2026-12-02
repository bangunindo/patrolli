// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineComponent, nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useItemForm } from '@/composables/useItemForm'
import { useItemsStore } from '@/stores/items.store'
import { FormMode } from '@@/shared/types/app.type'

vi.mock('vue-router', () => ({
	useRoute: () => ({ params: {} })
}))

vi.mock('@/app/helpers/app.helper', () => ({
	default: {
		getDefaultClusterValue: vi.fn(() => 'http://cluster-default'),
		getClusterValue: vi.fn((val?: string) => val || 'http://cluster-default')
	}
}))

describe('useItemForm CLONE initialization guard', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
	})

	function mountUseItemForm() {
		let exposed!: ReturnType<typeof useItemForm>
		const Comp = defineComponent({
			setup() {
				exposed = useItemForm({
					isTemplateContext: false,
					emits: vi.fn()
				})
				return {}
			},
			template: '<div />'
		})
		const wrapper = mount(Comp)
		return { wrapper, exposed }
	}

	it('preserves host_id, endpoint_id, and non-default config when cloning from a non-default cluster', async () => {
		const store = useItemsStore()
		const sourceItem = {
			item_id: 'item-1',
			name: 'HTTP Health',
			schedule: '60s',
			timeout_ms: 2500,
			host_id: 'host-99',
			endpoint_id: 'ep-77',
			cluster_url: 'http://cluster-secondary',
			config: {
				type: 'http',
				config: {
					path: '/healthz',
					method: 'GET'
				}
			}
		}

		store.toggleItemsModalForm(true, FormMode.CLONE, sourceItem as any)

		const fetchItemByIdSpy = vi
			.spyOn(store, 'fetchItemById')
			.mockResolvedValue(sourceItem as any)
		const fetchHostsSpy = vi.spyOn(store, 'fetchHosts').mockResolvedValue(undefined as any)
		const fetchTemplatesSpy = vi
			.spyOn(store, 'fetchTemplates')
			.mockResolvedValue(undefined as any)
		const fetchEndpointsSpy = vi
			.spyOn(store, 'fetchEndpoints')
			.mockResolvedValue(undefined as any)

		const { exposed } = mountUseItemForm()
		await flushPromises()
		await nextTick()

		expect(exposed.selectedCluster.value).toBe('http://cluster-secondary')
		expect(exposed.form.name).toBe('HTTP Health - CLONE')
		expect(exposed.form.host_id).toBe('host-99')
		expect(exposed.form.endpoint_id).toBe('ep-77')
		expect(exposed.form.config.type).toBe('http')
		expect(exposed.form.config.config).toMatchObject({ path: '/healthz', method: 'GET' })

		// Initialization should not trigger extra cluster-change fetches
		expect(fetchItemByIdSpy).toHaveBeenCalledTimes(1)
		expect(fetchHostsSpy).toHaveBeenCalledTimes(1)
		expect(fetchTemplatesSpy).toHaveBeenCalledTimes(1)
		expect(fetchEndpointsSpy).not.toHaveBeenCalled()

		// User changing cluster after initialization should reset cluster-scoped fields and refetch
		exposed.selectedCluster.value = 'http://cluster-third'
		await nextTick()

		expect(exposed.form.host_id).toBe('')
		expect(exposed.form.endpoint_id).toBeUndefined()
		expect(exposed.form.listener_id).toBeUndefined()
		expect(fetchHostsSpy).toHaveBeenLastCalledWith(['http://cluster-third'])
		expect(fetchTemplatesSpy).toHaveBeenLastCalledWith(['http://cluster-third'])
	})

	it('resets isInitializing via finally even if fetchItemById rejects', async () => {
		const store = useItemsStore()
		const sourceItem = {
			item_id: 'item-err',
			name: 'Broken Fetch Item',
			host_id: 'host-1',
			endpoint_id: 'ep-1',
			cluster_url: 'http://cluster-secondary',
			config: { type: 'snmp', config: { oid: '1.3.6.1' } }
		}

		store.toggleItemsModalForm(true, FormMode.CLONE, sourceItem as any)

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
		vi.spyOn(store, 'fetchItemById').mockRejectedValue(new Error('network down'))
		const fetchHostsSpy = vi.spyOn(store, 'fetchHosts').mockResolvedValue(undefined as any)
		vi.spyOn(store, 'fetchTemplates').mockResolvedValue(undefined as any)

		const { exposed } = mountUseItemForm()
		await flushPromises()
		await nextTick()

		expect(errorSpy).toHaveBeenCalledTimes(1)
		errorSpy.mockRestore()

		// isInitializing must be false so user cluster changes still take effect
		exposed.selectedCluster.value = 'http://cluster-other'
		await nextTick()

		expect(exposed.form.host_id).toBe('')
		expect(exposed.form.endpoint_id).toBeUndefined()
		expect(fetchHostsSpy).toHaveBeenCalledWith(['http://cluster-other'])
	})

	it('falls back to resolved_labels when item.labels is empty in CLONE mode, and preserves non-empty item.labels', async () => {
		const store = useItemsStore()
		const emptyLabelsItem = {
			item_id: 'item-empty-labels',
			name: 'Inherited Labels Item',
			host_id: 'host-1',
			labels: {},
			resolved_labels: { env: 'prod', team: 'infra' },
			config: { type: 'snmp', config: { oid: '1.3.6.1' } }
		}

		store.toggleItemsModalForm(true, FormMode.CLONE, emptyLabelsItem as any)
		vi.spyOn(store, 'fetchItemById').mockResolvedValue(emptyLabelsItem as any)
		vi.spyOn(store, 'fetchHosts').mockResolvedValue(undefined as any)
		vi.spyOn(store, 'fetchTemplates').mockResolvedValue(undefined as any)

		const { exposed } = mountUseItemForm()
		await flushPromises()
		await nextTick()

		expect(JSON.parse(exposed.form.labels)).toEqual({ env: 'prod', team: 'infra' })

		// Empty JSON string should also fall back to resolved_labels
		const emptyStringLabelsItem = {
			...emptyLabelsItem,
			item_id: 'item-empty-str',
			labels: '{}'
		}
		store.currentItem = emptyStringLabelsItem as any
		await nextTick()
		expect(JSON.parse(exposed.form.labels)).toEqual({ env: 'prod', team: 'infra' })

		// Non-empty item.labels should take precedence over resolved_labels
		const overrideLabelsItem = {
			...emptyLabelsItem,
			item_id: 'item-override',
			labels: { custom: 'yes' }
		}
		store.currentItem = overrideLabelsItem as any
		await nextTick()
		expect(JSON.parse(exposed.form.labels)).toEqual({ custom: 'yes' })
	})
})
