// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useMediaQuery } from '@vueuse/core'
import {
	computed,
	getCurrentInstance,
	onMounted,
	provide,
	ref,
	watch,
	type InjectionKey,
	type Ref
} from 'vue'

export type FilterSidebarLabelCacheGetter = (key: string) => Map<any, string>

export const FILTER_SIDEBAR_DESKTOP_QUERY = '(min-width: 1024px)'
export const FILTER_SIDEBAR_DESKTOP_KEY: InjectionKey<Ref<boolean>> =
	Symbol('filter-sidebar-desktop')
export const FILTER_SIDEBAR_LABEL_CACHE_KEY: InjectionKey<FilterSidebarLabelCacheGetter> = Symbol(
	'filter-sidebar-label-cache'
)

export interface UseFilterSidebarOptions {
	defaultDesktopOpen?: boolean
}

export function useFilterSidebar(options: UseFilterSidebarOptions = {}) {
	const isDesktop = useMediaQuery(FILTER_SIDEBAR_DESKTOP_QUERY)
	if (getCurrentInstance()) {
		provide(FILTER_SIDEBAR_DESKTOP_KEY, isDesktop)
	}
	const isMounted = ref(false)
	const desktopOpen = ref(options.defaultDesktopOpen ?? true)
	const mobileOpen = ref(false)

	onMounted(() => {
		isMounted.value = true
	})

	const isOpen = computed(() =>
		isMounted.value ? (isDesktop.value ? desktopOpen.value : mobileOpen.value) : false
	)

	watch(isDesktop, (desktop) => {
		if (desktop && mobileOpen.value) {
			mobileOpen.value = false
		}
	})

	function toggle() {
		if (isDesktop.value) {
			desktopOpen.value = !desktopOpen.value
		} else {
			mobileOpen.value = !mobileOpen.value
		}
	}

	return {
		isDesktop,
		isMounted,
		desktopOpen,
		mobileOpen,
		isOpen,
		toggle
	}
}
