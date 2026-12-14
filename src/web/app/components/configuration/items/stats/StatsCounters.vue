<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatUtcDateTimeWithRelative } from '@/app/helpers/date.helper'
import { computed } from 'vue'

defineOptions({
	name: 'stats-counters',
	alias: 'StatsCounters'
})

interface Props {
	totalChecks?: number
	totalRecords?: number
	totalFailures?: number
	totalDropped?: number
	lastRecordCount?: number | null
	consecutiveFailures?: number
	since?: string | null
	isListener?: boolean
}

interface CounterCard {
	testId: string
	title: string
	value: string
	valueTitle?: string
	subtitle: string
	cardClass: string
	titleClass: string
	valueClass: string
	subtitleClass: string
}

const props = withDefaults(defineProps<Props>(), {
	totalChecks: 0,
	totalRecords: 0,
	totalFailures: 0,
	totalDropped: 0,
	lastRecordCount: null,
	consecutiveFailures: 0,
	since: null,
	isListener: false
})

const counterCards = computed<CounterCard[]>(() => {
	const totalChecks = props.totalChecks.toLocaleString()
	const totalRecords = props.totalRecords.toLocaleString()
	const totalFailures = props.totalFailures.toLocaleString()
	const totalDropped = props.totalDropped.toLocaleString()
	const lastRecordCountValue = props.lastRecordCount
	const hasLastRecordCount = lastRecordCountValue != null
	const lastRecordCount = hasLastRecordCount ? lastRecordCountValue.toLocaleString() : '—'
	const consecutiveFailures = props.consecutiveFailures.toLocaleString()

	const cards: CounterCard[] = [
		{
			testId: 'counter-card-checks',
			title: props.isListener ? 'Events' : 'Checks',
			value: totalChecks,
			valueTitle: totalChecks,
			subtitle: 'Total started',
			cardClass: 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/50',
			titleClass: 'text-slate-500 dark:text-slate-400',
			valueClass: 'text-slate-800 dark:text-slate-100',
			subtitleClass: 'text-slate-400'
		},
		{
			testId: 'counter-card-records',
			title: 'Records',
			value: totalRecords,
			valueTitle: totalRecords,
			subtitle: 'Records collected',
			cardClass:
				'border-emerald-200/80 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20',
			titleClass: 'text-emerald-700 dark:text-emerald-400',
			valueClass: 'text-emerald-700 dark:text-emerald-400',
			subtitleClass: 'text-emerald-600/70 dark:text-emerald-400/60'
		},
		{
			testId: 'counter-card-failures',
			title: 'Failures',
			value: totalFailures,
			valueTitle: totalFailures,
			subtitle: 'Failed runs',
			cardClass:
				'border-rose-200/80 bg-rose-50/60 dark:border-rose-900/50 dark:bg-rose-950/20',
			titleClass: 'text-rose-700 dark:text-rose-400',
			valueClass: 'text-rose-700 dark:text-rose-400',
			subtitleClass: 'text-rose-600/70 dark:text-rose-400/60'
		},
		// RAW count, never %
		{
			testId: 'counter-card-dropped',
			title: 'Dropped',
			value: totalDropped,
			valueTitle: totalDropped,
			subtitle: 'Dropped records',
			cardClass:
				'border-purple-200/80 bg-purple-50/60 dark:border-purple-900/50 dark:bg-purple-950/20',
			titleClass: 'text-purple-700 dark:text-purple-400',
			valueClass: 'text-purple-700 dark:text-purple-400',
			subtitleClass: 'text-purple-600/70 dark:text-purple-400/60'
		}
	]

	if (!props.isListener) {
		cards.push({
			testId: 'counter-card-last-records',
			title: 'Last Records',
			value: lastRecordCount,
			valueTitle: hasLastRecordCount ? lastRecordCount : undefined,
			subtitle: 'Records in last run',
			cardClass: 'border-sky-200/80 bg-sky-50/60 dark:border-sky-900/50 dark:bg-sky-950/20',
			titleClass: 'text-sky-700 dark:text-sky-400',
			valueClass: 'text-sky-700 dark:text-sky-400',
			subtitleClass: 'text-sky-600/70 dark:text-sky-400/60'
		})
	}

	cards.push({
		testId: 'counter-card-consecutive-failures',
		title: 'Consecutive Failures',
		value: consecutiveFailures,
		valueTitle: consecutiveFailures,
		subtitle: 'Current failure streak',
		cardClass: [
			'border-amber-200/80 bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/20',
			props.isListener ? 'col-span-2' : ''
		]
			.filter(Boolean)
			.join(' '),
		titleClass: 'text-amber-700 dark:text-amber-400',
		valueClass: 'text-amber-700 dark:text-amber-400',
		subtitleClass: 'text-amber-600/70 dark:text-amber-400/60'
	})

	return cards
})

const sinceFormatted = computed(() => {
	if (!props.since) return null
	return formatUtcDateTimeWithRelative(props.since, undefined, '') || null
})
</script>

<template>
	<div class="flex flex-col gap-2">
		<div class="flex flex-col gap-0.5">
			<span
				class="text-[11px] font-bold tracking-wider uppercase text-slate-500 dark:text-slate-400"
			>
				COLLECTION COUNTERS
			</span>
			<span
				v-if="sinceFormatted"
				data-testid="counter-since"
				class="text-[10px] text-slate-400 font-mono"
				:title="`Cumulative counters started at ${sinceFormatted}. Node restarts reset these counters.`"
			>
				Cumulative totals since {{ sinceFormatted }}
			</span>
		</div>

		<div class="grid grid-cols-2 gap-2.5">
			<div
				v-for="card in counterCards"
				:key="card.testId"
				:data-testid="card.testId"
				class="border rounded-2xl p-3 flex flex-col gap-0.5 shadow-sm min-w-0"
				:class="card.cardClass"
			>
				<span
					data-testid="counter-title"
					class="text-[11px] font-medium"
					:class="card.titleClass"
				>
					{{ card.title }}
				</span>
				<span
					data-testid="counter-value"
					class="text-lg sm:text-xl font-bold truncate"
					:class="card.valueClass"
					:title="card.valueTitle"
				>
					{{ card.value }}
				</span>
				<span
					data-testid="counter-subtitle"
					class="text-[10px]"
					:class="card.subtitleClass"
				>
					{{ card.subtitle }}
				</span>
			</div>
		</div>
	</div>
</template>
