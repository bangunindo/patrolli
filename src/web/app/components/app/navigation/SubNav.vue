<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { useClusterUrlSync } from '@/composables/useClusterUrlSync'
import { computed } from 'vue'
import { useRoute } from 'vue-router'

export interface SubNavItem {
	key: string
	label: string
	to: string
	exact?: boolean
}

const props = defineProps<{
	items: SubNavItem[]
}>()

const route = useRoute()
const { buildRouteWithCluster } = useClusterUrlSync()

const normalizedPath = computed(() => {
	const trimmed = route.path.replace(/\/+$/, '')
	return trimmed || '/'
})

const isActive = (item: SubNavItem): boolean => {
	const target = item.to.replace(/\/+$/, '') || '/'
	if (item.exact) {
		return normalizedPath.value === target
	}
	return normalizedPath.value === target || normalizedPath.value.startsWith(`${target}/`)
}
</script>

<template>
	<div class="w-full">
		<div class="px-4 md:px-6">
			<div class="flex items-center justify-between gap-2 min-w-0">
				<div
					class="flex items-center gap-2 overflow-x-auto whitespace-nowrap scrollbar-none min-w-0 flex-1 py-1"
				>
					<template v-for="item in props.items" :key="item.key">
						<RouterLink
							:to="buildRouteWithCluster(item.to)"
							class="h-9 px-4 inline-flex items-center justify-center rounded-[10px] whitespace-nowrap flex-shrink-0 text-sm border transition-all duration-150 ease-in-out select-none"
							:class="{
								'bg-card border-primary text-primary font-semibold shadow-xs':
									isActive(item),
								'bg-card border-border text-muted-foreground font-medium hover:border-slate-400 dark:hover:border-slate-500 hover:text-foreground shadow-xs':
									!isActive(item)
							}"
						>
							{{ item.label }}
						</RouterLink>
					</template>
				</div>

				<div v-if="$slots.actions" class="flex-shrink-0 pl-1">
					<slot name="actions" />
				</div>
			</div>
		</div>

		<slot name="extra" />
	</div>
</template>
