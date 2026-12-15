<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import UiBadge from '@/components/ui/badge/Badge.vue'
import UiButton from '@/components/ui/button/Button.vue'
import {
	Card as UiCard,
	CardContent as UiCardContent,
	CardFooter as UiCardFooter,
	CardHeader as UiCardHeader,
	CardTitle as UiCardTitle
} from '@/components/ui/card'
import UiScrollArea from '@/components/ui/scroll-area/ScrollArea.vue'
import UiSeparator from '@/components/ui/separator/Separator.vue'
import {
	Sheet as UiSheet,
	SheetContent as UiSheetContent,
	SheetFooter as UiSheetFooter,
	SheetHeader as UiSheetHeader,
	SheetTitle as UiSheetTitle
} from '@/components/ui/sheet'
import {
	FILTER_SIDEBAR_DESKTOP_KEY,
	FILTER_SIDEBAR_DESKTOP_QUERY,
	FILTER_SIDEBAR_LABEL_CACHE_KEY
} from '@/composables/useFilterSidebar'
import { useMediaQuery } from '@vueuse/core'
import { computed, inject, onMounted, provide, reactive, ref, watch } from 'vue'

const props = withDefaults(
	defineProps<{
		desktopOpen?: boolean
		mobileOpen?: boolean
		title?: string
		activeCount?: number
	}>(),
	{
		desktopOpen: true,
		mobileOpen: false,
		title: 'Filters',
		activeCount: 0
	}
)

const emit = defineEmits<{
	'update:desktopOpen': [value: boolean]
	'update:mobileOpen': [value: boolean]
}>()

const injectedIsDesktop = inject(FILTER_SIDEBAR_DESKTOP_KEY, null)
const isDesktop = injectedIsDesktop ?? useMediaQuery(FILTER_SIDEBAR_DESKTOP_QUERY)
const isMounted = ref(false)

onMounted(() => {
	isMounted.value = true
})

const showDesktopCard = computed(() => !isMounted.value || isDesktop.value)

const sheetOpen = computed({
	get: () => isMounted.value && !isDesktop.value && props.mobileOpen,
	set: (value: boolean) => emit('update:mobileOpen', value)
})

if (!injectedIsDesktop) {
	watch(isDesktop, (desktop) => {
		if (desktop && props.mobileOpen) {
			emit('update:mobileOpen', false)
		}
	})
}

const labelCacheRegistry = new Map<string, Map<any, string>>()

function getLabelCache(key: string): Map<any, string> {
	let cache = labelCacheRegistry.get(key)
	if (!cache) {
		cache = reactive(new Map<any, string>())
		labelCacheRegistry.set(key, cache)
	}
	return cache
}

provide(FILTER_SIDEBAR_LABEL_CACHE_KEY, getLabelCache)
</script>

<template>
	<aside
		v-if="showDesktopCard"
		v-show="props.desktopOpen"
		:aria-label="props.title"
		class="hidden lg:flex flex-col w-[260px] xl:w-[280px] shrink-0 min-h-0"
	>
		<UiCard
			class="flex flex-col w-full min-h-0 max-h-full bg-[#F8FAFC]/60 dark:bg-card border-[#D8D9DB] dark:border-border rounded-lg shadow-sm overflow-hidden"
		>
			<UiCardHeader
				class="flex-row items-center justify-between gap-2 space-y-0 px-4 py-3.5 shrink-0"
			>
				<div class="flex items-center gap-2 min-w-0">
					<UiCardTitle class="text-sm font-semibold text-foreground truncate">
						{{ props.title }}
					</UiCardTitle>
					<UiBadge
						v-if="props.activeCount > 0"
						variant="secondary"
						class="h-5 px-1.5 text-xs font-medium shrink-0"
					>
						{{ props.activeCount }}
					</UiBadge>
				</div>

				<UiButton
					variant="ghost"
					size="sm"
					class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
					@click="emit('update:desktopOpen', false)"
				>
					Minimize
				</UiButton>
			</UiCardHeader>

			<UiSeparator />

			<UiScrollArea class="flex-1 min-h-0">
				<UiCardContent class="p-4 flex flex-col gap-4">
					<slot />
				</UiCardContent>
			</UiScrollArea>

			<template v-if="$slots.footer">
				<UiSeparator />
				<UiCardFooter class="shrink-0 px-4 py-3 bg-card block">
					<slot name="footer" />
				</UiCardFooter>
			</template>
		</UiCard>
	</aside>

	<UiSheet v-model:open="sheetOpen">
		<!-- Keep z-[45] below z-50 popovers (labels/autocomplete) teleported to body -->
		<UiSheetContent
			data-testid="filter-sidebar-sheet"
			side="left"
			class="flex flex-col w-full max-w-[320px] sm:max-w-[320px] p-0 gap-0 z-[45]"
			overlay-class="z-40 bg-slate-900/50 backdrop-blur-sm"
			:aria-describedby="undefined"
		>
			<UiSheetHeader
				class="flex-row items-center gap-2 space-y-0 px-4 py-3.5 pr-10 shrink-0 text-left"
			>
				<UiSheetTitle class="text-sm font-semibold text-foreground truncate">
					{{ props.title }}
				</UiSheetTitle>
				<UiBadge
					v-if="props.activeCount > 0"
					variant="secondary"
					class="h-5 px-1.5 text-xs font-medium shrink-0"
				>
					{{ props.activeCount }}
				</UiBadge>
			</UiSheetHeader>

			<UiSeparator />

			<UiScrollArea class="flex-1 min-h-0">
				<div class="p-4 flex flex-col gap-4">
					<slot />
				</div>
			</UiScrollArea>

			<template v-if="$slots.footer">
				<UiSeparator />
				<UiSheetFooter class="shrink-0 px-4 py-3 bg-card block">
					<slot name="footer" />
				</UiSheetFooter>
			</template>
		</UiSheetContent>
	</UiSheet>
</template>
