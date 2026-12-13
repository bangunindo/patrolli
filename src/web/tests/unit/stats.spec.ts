// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Stats from '@/components/configuration/items/stats/Stats.vue'
import StatsCounters from '@/components/configuration/items/stats/StatsCounters.vue'
import { useItemsStore } from '@/stores/items.store'
import type { ItemsStatsResponse } from '@@/shared/generated/patrolliAPI.schemas.type'
import type { IItem } from '@@/shared/types/item.type'

function createCurrentItem(partial: Partial<IItem>): IItem {
	return partial as IItem
}

function createStatsResponse(
	overrides?: Partial<ItemsStatsResponse['snapshot']>
): ItemsStatsResponse {
	return {
		since: '2026-12-13T00:00:00Z',
		snapshot: {
			state: 'ok',
			total_checks: 10,
			total_failures: 1,
			total_records: 500,
			total_dropped: 2,
			consecutive_failures: 3,
			retries: 0,
			last_record_count: 25,
			activity_ok: [],
			activity_fail: [],
			activity_window_end: '2026-12-13T01:00:00Z',
			...overrides
		}
	}
}

const mountOptions = {
	global: {
		stubs: {
			StatsHeader: true,
			StatsAlertBanner: true,
			StatsMetricsGrid: true,
			StatsActivityStrip: true,
			StatsRecentFailures: true,
			UiIcon: true
		}
	}
}

describe('Stats', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
	})

	it('forwards last_record_count, consecutive_failures, since, and isListener=false for polled items', () => {
		const itemsStore = useItemsStore()
		itemsStore.currentItem = createCurrentItem({
			item_id: 'item-1',
			name: 'CPU Check',
			type: 'snmp'
		})

		const stats = createStatsResponse({
			last_record_count: 25,
			consecutive_failures: 3
		})

		const wrapper = mount(Stats, {
			...mountOptions,
			props: { stats }
		})

		const counters = wrapper.findComponent(StatsCounters)
		expect(counters.exists()).toBe(true)
		expect(counters.props()).toMatchObject({
			lastRecordCount: 25,
			consecutiveFailures: 3,
			since: '2026-12-13T00:00:00Z',
			isListener: false
		})
	})

	it('forwards isListener=true and nullable last_record_count for listener items', () => {
		const itemsStore = useItemsStore()
		itemsStore.currentItem = createCurrentItem({
			item_id: 'item-2',
			name: 'Syslog Ingest',
			type: 'listener'
		})

		const stats = createStatsResponse({
			last_record_count: null,
			consecutive_failures: 0
		})

		const wrapper = mount(Stats, {
			...mountOptions,
			props: { stats }
		})

		const counters = wrapper.findComponent(StatsCounters)
		expect(counters.exists()).toBe(true)
		expect(counters.props()).toMatchObject({
			lastRecordCount: null,
			consecutiveFailures: 0,
			since: '2026-12-13T00:00:00Z',
			isListener: true
		})
	})

	it('renders StatsCounters with default props when stats is null', () => {
		const itemsStore = useItemsStore()
		itemsStore.currentItem = createCurrentItem({
			item_id: 'item-3',
			name: 'Pending Check',
			type: 'snmp'
		})

		const wrapper = mount(Stats, {
			...mountOptions,
			props: { stats: null }
		})

		const counters = wrapper.findComponent(StatsCounters)
		expect(counters.exists()).toBe(true)
		expect(counters.props()).toMatchObject({
			totalChecks: 0,
			totalRecords: 0,
			totalFailures: 0,
			totalDropped: 0,
			lastRecordCount: null,
			consecutiveFailures: 0,
			since: null,
			isListener: false
		})
	})
})
