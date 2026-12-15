// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import AppFilterSidebar from '@/components/app/AppFilterSidebar.vue'
import SheetContent from '@/components/ui/sheet/SheetContent.vue'
import { useFilterSidebar } from '@/composables/useFilterSidebar'

const globalStubs = {
	UiButton: { template: '<button><slot /></button>' },
	UiBadge: { template: '<span><slot /></span>' },
	UiIcon: { template: '<span class="icon-stub" />' },
	teleport: true
}

describe('useFilterSidebar & AppFilterSidebar', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = createPinia()
		setActivePinia(pinia)
	})

	it('should not render desktop card on mobile and should auto-close mobileOpen when resizing to desktop', async () => {
		const originalMatchMedia = window.matchMedia
		const listeners = new Set<(event: MediaQueryListEvent) => void>()
		let currentMatches = false

		const mediaQueryList = {
			get matches() {
				return currentMatches
			},
			media: '(min-width: 1024px)',
			onchange: null,
			addEventListener: vi.fn((event: string, listener: (e: MediaQueryListEvent) => void) => {
				if (event === 'change') listeners.add(listener)
			}),
			removeEventListener: vi.fn(
				(event: string, listener: (e: MediaQueryListEvent) => void) => {
					if (event === 'change') listeners.delete(listener)
				}
			),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn()
		} as unknown as MediaQueryList

		window.matchMedia = vi.fn().mockImplementation(() => mediaQueryList)

		try {
			const wrapper = mount(AppFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: false
				},
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			expect(wrapper.find('aside[aria-label="Filters"]').exists()).toBe(false)

			await wrapper.setProps({ mobileOpen: true })
			await flushPromises()
			expect(wrapper.find('aside[aria-label="Filters"]').exists()).toBe(false)

			currentMatches = true
			const changeEvent = {
				matches: true,
				media: '(min-width: 1024px)'
			} as MediaQueryListEvent
			for (const listener of listeners) {
				listener(changeEvent)
			}
			await flushPromises()

			expect(wrapper.emitted('update:mobileOpen')).toEqual([[false]])
			expect(wrapper.find('aside[aria-label="Filters"]').exists()).toBe(true)
		} finally {
			window.matchMedia = originalMatchMedia
		}
	})

	it('should prevent outside dismiss in SheetContent only for teleported dropdowns and poppers', async () => {
		const wrapper = mount(SheetContent, {
			global: {
				stubs: {
					DialogPortal: { template: '<div><slot /></div>' },
					DialogOverlay: { template: '<div />' },
					DialogClose: { template: '<button type="button"><slot /></button>' },
					DialogContent: {
						name: 'DialogContent',
						emits: ['pointer-down-outside', 'interact-outside', 'focus-outside'],
						template: '<div data-testid="dialog-content"><slot /></div>'
					},
					Icon: { template: '<span />' }
				}
			}
		})

		const teleportedDropdown = document.createElement('div')
		teleportedDropdown.className = 'select-dropdown-teleported'
		const dropdownItem = document.createElement('div')
		teleportedDropdown.appendChild(dropdownItem)

		const rekaPopper = document.createElement('div')
		rekaPopper.setAttribute('data-reka-popper-content-wrapper', '')
		const popperItem = document.createElement('div')
		rekaPopper.appendChild(popperItem)

		const plainOutside = document.createElement('div')

		document.body.append(teleportedDropdown, rekaPopper, plainOutside)

		try {
			const dialogContent = wrapper.findComponent({ name: 'DialogContent' })
			for (const eventName of [
				'pointer-down-outside',
				'interact-outside',
				'focus-outside'
			] as const) {
				const dropdownEvent = new CustomEvent(eventName, {
					cancelable: true,
					detail: { originalEvent: { target: dropdownItem } }
				})
				dialogContent.vm.$emit(eventName, dropdownEvent)
				expect(dropdownEvent.defaultPrevented).toBe(true)

				const popperEvent = new CustomEvent(eventName, {
					cancelable: true,
					detail: { originalEvent: { target: popperItem } }
				})
				dialogContent.vm.$emit(eventName, popperEvent)
				expect(popperEvent.defaultPrevented).toBe(true)

				const outsideEvent = new CustomEvent(eventName, {
					cancelable: true,
					detail: { originalEvent: { target: plainOutside } }
				})
				dialogContent.vm.$emit(eventName, outsideEvent)
				expect(outsideEvent.defaultPrevented).toBe(false)
			}
		} finally {
			teleportedDropdown.remove()
			rekaPopper.remove()
			plainOutside.remove()
		}
	})

	it('should manage desktop and mobile open states in useFilterSidebar', async () => {
		const originalMatchMedia = window.matchMedia
		const listeners = new Set<(event: MediaQueryListEvent) => void>()
		let currentMatches = true

		const mediaQueryList = {
			get matches() {
				return currentMatches
			},
			media: '(min-width: 1024px)',
			onchange: null,
			addEventListener: vi.fn((event: string, listener: (e: MediaQueryListEvent) => void) => {
				if (event === 'change') listeners.add(listener)
			}),
			removeEventListener: vi.fn(
				(event: string, listener: (e: MediaQueryListEvent) => void) => {
					if (event === 'change') listeners.delete(listener)
				}
			),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn()
		} as unknown as MediaQueryList

		window.matchMedia = vi.fn().mockImplementation(() => mediaQueryList)

		try {
			let sidebarState!: ReturnType<typeof useFilterSidebar>
			const Harness = defineComponent({
				setup() {
					sidebarState = useFilterSidebar()
					expect(sidebarState.isOpen.value).toBe(false)
					return () => null
				}
			})

			mount(Harness)
			await flushPromises()

			expect(sidebarState.isMounted.value).toBe(true)
			expect(sidebarState.isOpen.value).toBe(true)

			sidebarState.toggle()
			expect(sidebarState.desktopOpen.value).toBe(false)
			expect(sidebarState.mobileOpen.value).toBe(false)
			expect(sidebarState.isOpen.value).toBe(false)

			currentMatches = false
			for (const listener of listeners) {
				listener({
					matches: false,
					media: '(min-width: 1024px)'
				} as MediaQueryListEvent)
			}
			await flushPromises()

			expect(sidebarState.isOpen.value).toBe(false)
			sidebarState.toggle()
			expect(sidebarState.mobileOpen.value).toBe(true)
			expect(sidebarState.desktopOpen.value).toBe(false)
			expect(sidebarState.isOpen.value).toBe(true)

			currentMatches = true
			for (const listener of listeners) {
				listener({
					matches: true,
					media: '(min-width: 1024px)'
				} as MediaQueryListEvent)
			}
			await flushPromises()

			expect(sidebarState.mobileOpen.value).toBe(false)
			expect(sidebarState.isOpen.value).toBe(false)
		} finally {
			window.matchMedia = originalMatchMedia
		}
	})

	it('should share isDesktop from useFilterSidebar with AppFilterSidebar without registering a duplicate matchMedia listener', async () => {
		const originalMatchMedia = window.matchMedia
		const matchMediaMock = vi.fn().mockImplementation(() => ({
			matches: true,
			media: '(min-width: 1024px)',
			onchange: null,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn()
		}))
		window.matchMedia = matchMediaMock

		try {
			const Parent = defineComponent({
				components: { AppFilterSidebar },
				setup() {
					const { desktopOpen, mobileOpen } = useFilterSidebar()
					return { desktopOpen, mobileOpen }
				},
				template:
					'<AppFilterSidebar v-model:desktop-open="desktopOpen" v-model:mobile-open="mobileOpen" />'
			})

			const wrapper = mount(Parent, { global: { plugins: [pinia], stubs: globalStubs } })
			await flushPromises()

			expect(matchMediaMock).toHaveBeenCalledTimes(1)
			wrapper.unmount()
		} finally {
			window.matchMedia = originalMatchMedia
		}
	})

	it('should keep AppFilterSidebar sheet closed on desktop and open only on mobile after mount', async () => {
		const originalMatchMedia = window.matchMedia
		let currentMatches = true

		const mediaQueryList = {
			get matches() {
				return currentMatches
			},
			media: '(min-width: 1024px)',
			onchange: null,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn()
		} as unknown as MediaQueryList

		window.matchMedia = vi.fn().mockImplementation(() => mediaQueryList)

		try {
			const sheetStub = {
				name: 'Sheet',
				props: ['open'],
				template: '<div data-testid="sheet-stub"><slot /></div>'
			}
			const sheetContentStub = {
				name: 'SheetContent',
				template: '<div><slot /></div>'
			}
			const sheetTitleStub = {
				template: '<div><slot /></div>'
			}

			const desktopWrapper = mount(AppFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: true
				},
				global: {
					stubs: {
						...globalStubs,
						Sheet: sheetStub,
						UiSheet: sheetStub,
						SheetContent: sheetContentStub,
						UiSheetContent: sheetContentStub,
						SheetTitle: sheetTitleStub,
						UiSheetTitle: sheetTitleStub
					}
				}
			})
			await flushPromises()

			expect(desktopWrapper.findComponent({ name: 'Sheet' }).props('open')).toBe(false)

			currentMatches = false
			const mobileWrapper = mount(AppFilterSidebar, {
				props: {
					desktopOpen: true,
					mobileOpen: true
				},
				global: {
					stubs: {
						...globalStubs,
						Sheet: sheetStub,
						UiSheet: sheetStub,
						SheetContent: sheetContentStub,
						UiSheetContent: sheetContentStub,
						SheetTitle: sheetTitleStub,
						UiSheetTitle: sheetTitleStub
					}
				}
			})
			await flushPromises()

			expect(mobileWrapper.findComponent({ name: 'Sheet' }).props('open')).toBe(true)
			expect(mobileWrapper.find('[data-testid="filter-sidebar-sheet"]').exists()).toBe(true)
		} finally {
			window.matchMedia = originalMatchMedia
		}
	})
})
