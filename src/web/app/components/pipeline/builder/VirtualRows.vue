<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts" generic="T">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useVirtualList } from '@vueuse/core'

const FALLBACK_ROW_COUNT = 20

const props = defineProps<{
	items: T[]
	itemHeight: number
	getKey: (item: T) => string
	/** The list scrolls back to the top whenever this changes. */
	resetKey?: string
}>()

const emit = defineEmits<{
	(e: 'nearEnd'): void
	/** The items that are rendered now, and none once the list is gone. */
	(e: 'visible', items: T[]): void
}>()

const { list, containerProps, wrapperProps, scrollTo } = useVirtualList(
	computed(() => props.items),
	{ itemHeight: props.itemHeight, overscan: 10 }
)

// The virtual list is empty until its container has been measured.
const rows = computed(() =>
	list.value.length > 0
		? list.value
		: props.items.slice(0, FALLBACK_ROW_COUNT).map((data, index) => ({ data, index }))
)

watch(
	() => props.resetKey,
	() => scrollTo(0)
)

watch(
	rows,
	(value) =>
		emit(
			'visible',
			value.map(({ data }) => data)
		),
	{ immediate: true }
)
onBeforeUnmount(() => emit('visible', []))

function onScroll(event: Event) {
	containerProps.onScroll()
	const el = event.target as HTMLElement
	if (el.scrollHeight - el.scrollTop - el.clientHeight < props.itemHeight * 2) emit('nearEnd')
}
</script>

<template>
	<div
		:ref="containerProps.ref"
		:style="containerProps.style"
		class="overflow-y-auto"
		@scroll="onScroll"
	>
		<div v-bind="wrapperProps">
			<div
				v-for="{ data } in rows"
				:key="getKey(data)"
				:style="{ height: `${itemHeight}px` }"
				class="border-b border-border/50"
			>
				<slot :item="data" />
			</div>
		</div>
		<slot name="footer" />
	</div>
</template>
