<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AlignedDiffLine, AlignedDiffRow } from '@/app/helpers/json-diff.helper'

const props = withDefaults(
	defineProps<{
		rows: AlignedDiffRow[]
		side: 'before' | 'after'
		activeHunkIndex?: number
	}>(),
	{
		activeHunkIndex: -1
	}
)

const emit = defineEmits<{
	scroll: [payload: { scrollTop: number; scrollLeft: number }]
}>()

const scrollContainerRef = ref<HTMLElement | null>(null)

function getLine(row: AlignedDiffRow): AlignedDiffLine {
	return props.side === 'before' ? row.left : row.right
}

const renderedRows = computed(() =>
	props.rows.map((row) => ({
		row,
		line: getLine(row)
	}))
)

function getMarker(line: AlignedDiffLine): string {
	if (line.type === 'removed') return '-'
	if (line.type === 'added') return '+'
	if (line.type === 'modified') return props.side === 'before' ? '-' : '+'
	return ' '
}

function isRowActive(row: AlignedDiffRow): boolean {
	return props.activeHunkIndex >= 0 && row.hunkIndex === props.activeHunkIndex
}

function getRowClass(line: AlignedDiffLine): string {
	if (line.type === 'empty') {
		return 'bg-slate-100/70 dark:bg-slate-900/70 select-none'
	}
	if (line.type === 'removed' || (line.type === 'modified' && props.side === 'before')) {
		return 'bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
	}
	if (line.type === 'added' || (line.type === 'modified' && props.side === 'after')) {
		return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
	}
	return 'text-slate-700 dark:text-slate-300'
}

function getGutterClass(row: AlignedDiffRow, line: AlignedDiffLine): string {
	const activeBorder = isRowActive(row)
		? 'border-l-2 border-sky-500'
		: 'border-l-2 border-transparent'

	if (line.type === 'empty') {
		return `${activeBorder} bg-slate-100 dark:bg-slate-900 text-slate-400/50 dark:text-slate-600/50`
	}
	if (line.type === 'removed' || (line.type === 'modified' && props.side === 'before')) {
		return `${activeBorder} bg-rose-100/80 dark:bg-rose-950 text-rose-600 dark:text-rose-400`
	}
	if (line.type === 'added' || (line.type === 'modified' && props.side === 'after')) {
		return `${activeBorder} bg-emerald-100/80 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400`
	}
	return `${activeBorder} bg-slate-50 dark:bg-slate-950 text-slate-400 dark:text-slate-500`
}

function getInlineHighlightClass(): string {
	return props.side === 'before'
		? 'bg-rose-200/80 dark:bg-rose-800/70 rounded-xs'
		: 'bg-emerald-200/80 dark:bg-emerald-800/70 rounded-xs'
}

function onScroll(event: Event) {
	const el = event.target as HTMLElement | null
	if (!el) return
	emit('scroll', {
		scrollTop: el.scrollTop,
		scrollLeft: el.scrollLeft
	})
}

function setScroll(scrollTop: number, scrollLeft: number) {
	const el = scrollContainerRef.value
	if (!el) return
	el.scrollTop = scrollTop
	el.scrollLeft = scrollLeft
}

function scrollToRow(rowIndex: number) {
	const container = scrollContainerRef.value
	if (!container) return
	const rowEl = container.querySelector<HTMLElement>(`[data-row-index="${rowIndex}"]`)
	const rowOffset = rowEl && rowEl.offsetTop > 0 ? rowEl.offsetTop : rowIndex * 20
	container.scrollTop = Math.max(0, rowOffset - 40)
}

defineExpose({
	setScroll,
	scrollToRow
})
</script>

<template>
	<div
		ref="scrollContainerRef"
		:data-testid="`json-diff-pane-${side}`"
		class="relative h-full overflow-auto font-mono text-xs"
		@scroll="onScroll"
	>
		<div class="min-w-max py-1">
			<div
				v-for="{ row, line } in renderedRows"
				:key="row.index"
				:data-row-index="row.index"
				:data-hunk-index="row.hunkIndex ?? ''"
				:data-diff-type="line.type"
				:class="['h-5 leading-5 flex items-stretch whitespace-pre', getRowClass(line)]"
			>
				<span
					:class="[
						'sticky left-0 z-10 flex shrink-0 select-none border-r border-slate-200/70 dark:border-slate-800/80',
						getGutterClass(row, line)
					]"
				>
					<span class="w-9 text-right pr-2 text-[10px] leading-5">
						{{ line.lineNumber ?? '' }}
					</span>
					<span class="w-4 text-center font-bold leading-5">
						{{ getMarker(line) }}
					</span>
				</span>

				<span class="px-2.5 leading-5">
					<template v-if="line.segments && line.segments.length > 0">
						<span
							v-for="(seg, sIdx) in line.segments"
							:key="sIdx"
							:class="seg.highlight ? getInlineHighlightClass() : undefined"
							>{{ seg.value }}</span
						>
					</template>
					<template v-else>{{ line.text }}</template>
				</span>
			</div>
		</div>
	</div>
</template>
