// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import StatsCounters from '@/components/configuration/items/stats/StatsCounters.vue'

function getCardByTestId(wrapper: VueWrapper, cardTestId: string) {
	const card = wrapper.find(`[data-testid="${cardTestId}"]`)
	if (!card.exists()) {
		throw new Error(`Counter card "${cardTestId}" not found`)
	}
	return {
		title: card.get('[data-testid="counter-title"]').text(),
		value: card.get('[data-testid="counter-value"]').text(),
		valueTitle: card.get('[data-testid="counter-value"]').attributes('title'),
		subtitle: card.get('[data-testid="counter-subtitle"]').text()
	}
}

describe('StatsCounters', () => {
	it('renders all 6 counter cards with expected titles, default values, and subtitles', () => {
		const wrapper = mount(StatsCounters)
		expect(wrapper.findAll('[data-testid^="counter-card-"]')).toHaveLength(6)

		expect(getCardByTestId(wrapper, 'counter-card-checks')).toEqual({
			title: 'Checks',
			value: '0',
			valueTitle: '0',
			subtitle: 'Total started'
		})
		expect(getCardByTestId(wrapper, 'counter-card-records')).toEqual({
			title: 'Records',
			value: '0',
			valueTitle: '0',
			subtitle: 'Records collected'
		})
		expect(getCardByTestId(wrapper, 'counter-card-failures')).toEqual({
			title: 'Failures',
			value: '0',
			valueTitle: '0',
			subtitle: 'Failed runs'
		})
		expect(getCardByTestId(wrapper, 'counter-card-dropped')).toEqual({
			title: 'Dropped',
			value: '0',
			valueTitle: '0',
			subtitle: 'Dropped records'
		})
		expect(getCardByTestId(wrapper, 'counter-card-last-records')).toEqual({
			title: 'Last Records',
			value: '—',
			valueTitle: undefined,
			subtitle: 'Records in last run'
		})
		expect(getCardByTestId(wrapper, 'counter-card-consecutive-failures')).toEqual({
			title: 'Consecutive Failures',
			value: '0',
			valueTitle: '0',
			subtitle: 'Current failure streak'
		})
		expect(
			wrapper.get('[data-testid="counter-card-consecutive-failures"]').classes()
		).not.toContain('col-span-2')
	})

	it('renders "—" without title attribute when lastRecordCount is explicitly null', () => {
		const wrapper = mount(StatsCounters, {
			props: {
				lastRecordCount: null
			}
		})

		expect(getCardByTestId(wrapper, 'counter-card-last-records')).toEqual({
			title: 'Last Records',
			value: '—',
			valueTitle: undefined,
			subtitle: 'Records in last run'
		})
	})

	it('renders 0 with title when lastRecordCount and consecutiveFailures are explicitly 0', () => {
		const wrapper = mount(StatsCounters, {
			props: {
				lastRecordCount: 0,
				consecutiveFailures: 0
			}
		})

		expect(getCardByTestId(wrapper, 'counter-card-last-records')).toEqual({
			title: 'Last Records',
			value: '0',
			valueTitle: '0',
			subtitle: 'Records in last run'
		})
		expect(getCardByTestId(wrapper, 'counter-card-consecutive-failures')).toEqual({
			title: 'Consecutive Failures',
			value: '0',
			valueTitle: '0',
			subtitle: 'Current failure streak'
		})
		expect(
			wrapper.get('[data-testid="counter-card-consecutive-failures"]').classes()
		).not.toContain('col-span-2')
	})

	it('formats large numbers with toLocaleString for Last Records and Consecutive Failures', () => {
		const formattedRecords = (1234).toLocaleString()
		const formattedFailures = (5678).toLocaleString()

		const wrapper = mount(StatsCounters, {
			props: {
				lastRecordCount: 1234,
				consecutiveFailures: 5678
			}
		})

		expect(getCardByTestId(wrapper, 'counter-card-last-records')).toEqual({
			title: 'Last Records',
			value: formattedRecords,
			valueTitle: formattedRecords,
			subtitle: 'Records in last run'
		})
		expect(getCardByTestId(wrapper, 'counter-card-consecutive-failures')).toEqual({
			title: 'Consecutive Failures',
			value: formattedFailures,
			valueTitle: formattedFailures,
			subtitle: 'Current failure streak'
		})
	})

	it('renders 5 cards, hides Last Records, and spans Consecutive Failures across 2 columns when isListener is true', () => {
		const wrapper = mount(StatsCounters, {
			props: {
				isListener: true
			}
		})

		expect(wrapper.findAll('[data-testid^="counter-card-"]')).toHaveLength(5)
		expect(getCardByTestId(wrapper, 'counter-card-checks')).toEqual({
			title: 'Events',
			value: '0',
			valueTitle: '0',
			subtitle: 'Total started'
		})
		expect(wrapper.find('[data-testid="counter-card-last-records"]').exists()).toBe(false)
		expect(
			wrapper.get('[data-testid="counter-card-consecutive-failures"]').classes()
		).toContain('col-span-2')
	})

	it('renders cumulative totals since caption and tooltip when since is provided', () => {
		const wrapper = mount(StatsCounters, {
			props: {
				since: '2026-12-13T00:00:00Z'
			}
		})

		const sinceEl = wrapper.find('[data-testid="counter-since"]')
		expect(sinceEl.exists()).toBe(true)
		expect(sinceEl.text()).toContain('Cumulative totals since ')
		expect(sinceEl.attributes('title')).toMatch(/^Cumulative counters started at /)
	})

	it('does not render cumulative totals since caption when since is omitted or null', () => {
		const defaultWrapper = mount(StatsCounters)
		expect(defaultWrapper.find('[data-testid="counter-since"]').exists()).toBe(false)

		const nullWrapper = mount(StatsCounters, {
			props: {
				since: null
			}
		})
		expect(nullWrapper.find('[data-testid="counter-since"]').exists()).toBe(false)
	})
})
