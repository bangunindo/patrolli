// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import itemsApi from '@/app/api/items.api'
import { getItemExecuteDisabledReason, mapExecuteNowError } from '@/app/helpers/item.helper'
import ConfigDrawer from '@/components/app/navigation/ConfigDrawer.vue'
import ItemModalDetail from '@/components/configuration/items/ModalDetail.vue'
import ModalExecuteNow from '@/components/configuration/items/ModalExecuteNow.vue'
import { useItemsStore } from '@/stores/items.store'

const dialogStubs = {
	UiDialog: {
		name: 'UiDialog',
		props: ['open'],
		emits: ['update:open'],
		template: '<div><slot /></div>'
	},
	UiDialogContent: {
		name: 'UiDialogContent',
		props: ['overlayClass'],
		template: '<div><slot /></div>'
	},
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<div><slot /></div>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiBadge: { template: '<span class="badge"><slot /></span>' },
	UiButton: {
		props: ['disabled'],
		template: '<button :disabled="disabled"><slot /></button>'
	},
	UiIcon: true,
	TooltipProvider: { template: '<div><slot /></div>' },
	Tooltip: { template: '<div><slot /></div>' },
	TooltipTrigger: { template: '<div><slot /></div>' },
	TooltipContent: { template: '<div class="tooltip-content"><slot /></div>' }
}

describe('getItemExecuteDisabledReason', () => {
	it('returns null for active schedulable items', () => {
		expect(
			getItemExecuteDisabledReason({
				resolved_adm_status: 1,
				type: 'snmp'
			})
		).toBeNull()
	})

	it('returns reason for inactive items', () => {
		expect(
			getItemExecuteDisabledReason({
				resolved_adm_status: 0,
				type: 'snmp'
			})
		).toContain('Inactive')
	})

	it('returns reason for listener items', () => {
		expect(
			getItemExecuteDisabledReason({
				resolved_adm_status: 1,
				type: 'listener'
			})
		).toContain('Listener')
	})

	it('returns reason when item is null', () => {
		expect(getItemExecuteDisabledReason(null)).toBeTruthy()
	})
})

describe('mapExecuteNowError', () => {
	it('maps 400 Bad Request to Invalid item UUID', () => {
		const res = mapExecuteNowError({ status: 400 })
		expect(res.outcome).toBe('error')
		expect(res.statusCode).toBe(400)
		expect(res.title).toBe('Invalid item UUID')
	})

	it('maps 401 Unauthorized to Unauthenticated', () => {
		const res = mapExecuteNowError({ status: 401 })
		expect(res.outcome).toBe('error')
		expect(res.statusCode).toBe(401)
		expect(res.title).toBe('Unauthenticated')
	})

	it('maps 409 Conflict to already_running', () => {
		const res = mapExecuteNowError({
			status: 409,
			data: { error: { title: 'Item is already running' } }
		})
		expect(res.outcome).toBe('already_running')
		expect(res.statusCode).toBe(409)
		expect(res.title).toBe('Item is already running')
	})

	it('maps 422 Unprocessable Entity (Axios response shape) to not_schedulable', () => {
		const res = mapExecuteNowError({
			status: 422,
			data: { error: { title: 'Item is not schedulable' } }
		})
		expect(res.outcome).toBe('not_schedulable')
		expect(res.statusCode).toBe(422)
		expect(res.title).toBe('Item is not schedulable')
	})

	it('maps 404 Not Found to not_found', () => {
		const res = mapExecuteNowError({
			status: 404,
			data: { error: { title: 'Item not found' } }
		})
		expect(res.outcome).toBe('not_found')
		expect(res.statusCode).toBe(404)
	})

	it('maps 503 Service Unavailable with failed_nodes to unreachable', () => {
		const res = mapExecuteNowError({
			status: 503,
			data: {
				error: {
					title: 'Some nodes did not answer',
					data: { failed_nodes: 2 }
				}
			}
		})
		expect(res.outcome).toBe('unreachable')
		expect(res.statusCode).toBe(503)
		expect(res.failedNodes).toBe(2)
		expect(res.message).toContain('2 nodes')
	})

	it('maps unknown errors to generic error outcome', () => {
		const res = mapExecuteNowError({ message: 'Network error' })
		expect(res.outcome).toBe('error')
		expect(res.message).toBe('Network error')
	})
})

describe('useItemsStore.executeItemNow', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.restoreAllMocks()
	})

	it('returns scheduled outcome on 202 response and forwards item cluster_url', async () => {
		const spy = vi.spyOn(itemsApi, 'executeNow').mockResolvedValue({
			success: true,
			status_code: 202,
			data: {
				item_id: 'item-123',
				node_id: 'node-456'
			}
		})

		const store = useItemsStore()
		const result = await store.executeItemNow(
			{
				item_id: 'item-123',
				cluster_url: 'http://cluster-a:8080'
			} as any,
			['http://cluster-b:8080']
		)

		expect(spy).toHaveBeenCalledWith('item-123', ['http://cluster-a:8080'])
		expect(result.outcome).toBe('scheduled')
		expect(result.statusCode).toBe(202)
		expect(result.nodeId).toBe('node-456')
		expect(store.loading.execute).toBe(false)
	})

	it('returns normalized error outcome on API rejection', async () => {
		vi.spyOn(itemsApi, 'executeNow').mockRejectedValue({
			status: 409,
			data: { error: { title: 'Item is already running' } }
		})

		const store = useItemsStore()
		const result = await store.executeItemNow({ item_id: 'item-123' } as any)

		expect(result.outcome).toBe('already_running')
		expect(result.statusCode).toBe(409)
		expect(store.loading.execute).toBe(false)
	})
})

describe('ModalExecuteNow', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.restoreAllMocks()
	})

	it('shows confirmation first, then transitions to 202 scheduled result with node name and emits executed', async () => {
		vi.spyOn(itemsApi, 'executeNow').mockResolvedValue({
			success: true,
			status_code: 202,
			data: {
				item_id: 'item-1',
				node_id: 'node-1'
			}
		})

		const wrapper = mount(ModalExecuteNow, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'CPU Poll',
					host_name: 'router-01',
					resolved_schedule: '30s'
				} as any,
				nodes: [{ node_id: 'node-1', name: 'poller-east' } as any]
			},
			global: {
				stubs: dialogStubs
			}
		})

		expect(wrapper.text()).toContain('Execute Item Now')
		expect(wrapper.text()).toContain('CPU Poll')
		expect(wrapper.text()).toContain('router-01')

		const confirmButton = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		expect(confirmButton).toBeDefined()
		await confirmButton!.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('Execution Result')
		expect(wrapper.text()).toContain('202 Accepted')
		expect(wrapper.text()).toContain('poller-east (node-1)')
		expect(wrapper.emitted('executed')).toHaveLength(1)
	})

	it('transitions to 409 result without emitting executed', async () => {
		vi.spyOn(itemsApi, 'executeNow').mockRejectedValue({
			status: 409,
			data: { error: { title: 'Item is already running' } }
		})

		const wrapper = mount(ModalExecuteNow, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'CPU Poll'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const confirmButton = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		await confirmButton!.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('409 Already Running')
		expect(wrapper.text()).toContain('Item is already running')
		expect(wrapper.emitted('executed')).toBeUndefined()
	})

	it('transitions to 503 Unreachable result with failed nodes count', async () => {
		vi.spyOn(itemsApi, 'executeNow').mockRejectedValue({
			status: 503,
			data: {
				error: {
					title: 'Some nodes did not answer',
					data: { failed_nodes: 2 }
				}
			}
		})

		const wrapper = mount(ModalExecuteNow, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'CPU Poll'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const confirmButton = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		await confirmButton!.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('503 Unreachable')
		expect(wrapper.text()).toContain('Failed Nodes')
		expect(wrapper.text()).toContain('2')
		expect(wrapper.emitted('executed')).toBeUndefined()
	})

	it('blocks dismissal while execution is in flight', async () => {
		const store = useItemsStore()
		store.loading.execute = true

		const wrapper = mount(ModalExecuteNow, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'CPU Poll'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const dialog = wrapper.findComponent({ name: 'UiDialog' })
		dialog.vm.$emit('update:open', false)
		await flushPromises()
		expect(wrapper.emitted('dismiss')).toBeUndefined()

		store.loading.execute = false
		dialog.vm.$emit('update:open', false)
		await flushPromises()
		expect(wrapper.emitted('dismiss')).toHaveLength(1)
	})

	it('renders dialog content and overlay above standard z-50 modals', () => {
		const wrapper = mount(ModalExecuteNow, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'CPU Poll'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const content = wrapper.findComponent({ name: 'UiDialogContent' })
		expect(content.props('overlayClass')).toContain('z-[60]')
		expect(content.attributes('class')).toContain('z-[60]')
	})
})

describe('Item ModalDetail Execute Now button', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
	})

	it('emits execute when clicking Execute Now on an active schedulable item', async () => {
		const item = {
			item_id: 'item-1',
			resolved_name: 'SNMP Poll',
			resolved_adm_status: 1,
			type: 'snmp'
		} as any

		const wrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item
			},
			global: {
				stubs: dialogStubs
			}
		})

		const executeBtn = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		expect(executeBtn).toBeDefined()
		expect(executeBtn!.attributes('disabled')).toBeUndefined()

		await executeBtn!.trigger('click')
		expect(wrapper.emitted('execute')).toEqual([[item]])
	})

	it('disables Execute Now with tooltip reason for inactive or listener items', () => {
		const inactiveWrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-2',
					resolved_name: 'Inactive Poll',
					resolved_adm_status: 0,
					type: 'snmp'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const inactiveBtn = inactiveWrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		expect(inactiveBtn?.attributes('disabled')).toBeDefined()
		expect(inactiveWrapper.text()).toContain('Inactive items cannot be executed manually.')

		const listenerWrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-3',
					resolved_name: 'Syslog Listener',
					resolved_adm_status: 1,
					type: 'listener'
				} as any
			},
			global: {
				stubs: dialogStubs
			}
		})

		const listenerBtn = listenerWrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		expect(listenerBtn?.attributes('disabled')).toBeDefined()
		expect(listenerWrapper.text()).toContain('Listener items are push/event-driven')
	})

	it('renders disabled button without unavailable tooltip while loading item detail', () => {
		const store = useItemsStore()
		store.loading.form = true

		const wrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item: null
			},
			global: {
				stubs: dialogStubs
			}
		})

		const executeBtn = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Execute Now'))
		expect(executeBtn?.attributes('disabled')).toBeDefined()
		expect(wrapper.text()).not.toContain('Item data is not available.')
	})

	it('blocks dialog dismissal when preventClose is true and allows it when false', async () => {
		const wrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					resolved_name: 'SNMP Poll',
					resolved_adm_status: 1,
					type: 'snmp'
				} as any,
				preventClose: true
			},
			global: {
				stubs: dialogStubs
			}
		})

		const dialog = wrapper.findComponent({ name: 'UiDialog' })
		dialog.vm.$emit('update:open', false)
		await flushPromises()
		expect(wrapper.emitted('dismiss')).toBeUndefined()

		await wrapper.setProps({ preventClose: false })
		dialog.vm.$emit('update:open', false)
		await flushPromises()
		expect(wrapper.emitted('dismiss')).toHaveLength(1)
	})
})

describe('ConfigDrawer closeOnEscape', () => {
	it('ignores Escape key when closeOnEscape is false and closes when true', async () => {
		const wrapper = mount(ConfigDrawer, {
			props: {
				modelValue: true,
				closeOnEscape: false
			},
			global: {
				stubs: {
					UiButton: { template: '<button><slot /></button>' },
					UiIcon: true
				}
			}
		})

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		expect(wrapper.emitted('close')).toBeUndefined()
		expect(wrapper.emitted('update:modelValue')).toBeUndefined()

		await wrapper.setProps({ closeOnEscape: true })
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		expect(wrapper.emitted('close')).toHaveLength(1)
		expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

		wrapper.unmount()
	})
})

describe('ConfigDrawer desktop container styling', () => {
	it('aligns desktop drawer outer container tokens with AppLayoutPageContainer', () => {
		const originalMatchMedia = window.matchMedia
		window.matchMedia = vi.fn().mockImplementation((query: string) => ({
			matches: query === '(min-width: 1280px)',
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn()
		}))

		try {
			const wrapper = mount(ConfigDrawer, {
				props: {
					modelValue: true
				},
				global: {
					stubs: {
						UiButton: { template: '<button><slot /></button>' },
						UiIcon: true
					}
				}
			})

			const drawerWrapper = wrapper.find('.viewport-lock-drawer')
			expect(drawerWrapper.exists()).toBe(true)
			expect(drawerWrapper.classes()).toContain('top-[68px]')
			expect(drawerWrapper.classes()).not.toContain('top-[72px]')

			const aside = wrapper.find('aside')
			expect(aside.exists()).toBe(true)
			const asideClasses = aside.classes()
			expect(asideClasses).toContain('rounded-xl')
			expect(asideClasses).toContain('border')
			expect(asideClasses).toContain('border-border')
			expect(asideClasses).toContain('bg-card')
			expect(asideClasses).toContain('text-card-foreground')
			expect(asideClasses).toContain('shadow-xs')
			expect(asideClasses).toContain('overflow-hidden')
			expect(asideClasses).toContain('h-[calc(100vh-160px)]')
			expect(asideClasses).not.toContain('rounded-2xl')
			expect(asideClasses).not.toContain('shadow-sm')
			expect(asideClasses).not.toContain('h-[calc(100vh-170px)]')

			const asideChildren = aside.element.children
			expect(asideChildren[0]?.classList.contains('rounded-t-2xl')).toBe(false)
			expect(asideChildren[2]?.classList.contains('rounded-b-2xl')).toBe(false)

			wrapper.unmount()
		} finally {
			window.matchMedia = originalMatchMedia
		}
	})
})
