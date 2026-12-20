// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import '@/prototypes/string.prototype'
import {
	resetConfigurationFilterTestContext,
	mockRoute,
	mockReplace,
	globalStubs
} from './helpers/configuration-filters.setup'

vi.stubGlobal('definePageMeta', vi.fn())

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		push: vi.fn(),
		replace: mockReplace
	})
}))

vi.mock('@/app/services/http.service', async () => {
	const { createHttpServiceMock } = await import('./helpers/configuration-filters.setup')
	return createHttpServiceMock()
})

vi.mock('@/app/api/hosts.api', async () => {
	const { createHostsApiMock } = await import('./helpers/configuration-filters.setup')
	return createHostsApiMock()
})

import type { ItemsStatsResponse } from '@@/shared/generated/patrolliAPI.schemas.type'
import type { IItem, IItems } from '@@/shared/types/item.type'
import type { ItemStatsEntry } from '@@/shared/types/item-stats-ws.type'
import { useItemsStore } from '@/stores/items.store'
import Stats from '@/components/configuration/items/stats/Stats.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'

function makeStatsResponse(checks: number, records: number): ItemsStatsResponse {
	return {
		since: '2026-12-04T00:00:00Z',
		snapshot: {
			activity_fail: [],
			activity_ok: [],
			activity_window_end: '2026-12-04T12:00:00Z',
			consecutive_failures: 0,
			last_attempt: '2026-12-04T12:00:00Z',
			last_duration_ms: 12,
			last_failure: null,
			last_lag_ms: 1,
			last_nonempty: '2026-12-04T12:00:00Z',
			last_record_count: records,
			last_success: '2026-12-04T12:00:00Z',
			next_check: '2026-12-04T12:00:30Z',
			recent_failures: [],
			retries: 0,
			state: 'ok',
			total_checks: checks,
			total_dropped: 0,
			total_failures: 0,
			total_records: records
		}
	}
}

const tableStubWithHealthSlots = {
	...globalStubs,
	AppTable: {
		props: ['data'],
		template: `
			<div class="app-table-stub">
				<div v-for="row in data" :key="row.item_id" :data-testid="'row-' + row.item_id">
					<div class="health-col">
						<slot name="col.health" :data="row" />
					</div>
					<div class="output-col">
						<slot name="col.output" :data="row" />
					</div>
				</div>
			</div>
		`
	}
}

const statsStubs = {
	UiIcon: { template: '<span class="icon-stub" />' },
	StatsHeader: {
		props: ['itemName', 'itemState'],
		template: '<div class="stats-header-stub">{{ itemName }}:{{ itemState }}</div>'
	},
	StatsAlertBanner: { template: '<div class="stats-alert-stub" />' },
	StatsMetricsGrid: {
		props: ['totalChecks'],
		template: '<div class="stats-metrics-stub">{{ totalChecks }}</div>'
	},
	StatsCounters: {
		props: ['totalChecks', 'totalRecords'],
		template: '<div class="stats-counters-stub">{{ totalChecks }}:{{ totalRecords }}</div>'
	},
	StatsActivityStrip: { template: '<div class="stats-activity-stub" />' },
	StatsRecentFailures: { template: '<div class="stats-failures-stub" />' }
}

describe('Item stats WebSocket-only behavior', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Stats.vue', () => {
		it('ignores currentItem.stats when props.stats is null and shows waiting state', () => {
			const store = useItemsStore()
			store.currentItem = {
				item_id: 'item-1',
				name: 'CPU Item',
				type: 'snmp',
				stats: makeStatsResponse(99, 500)
			} as unknown as IItem

			const wrapper = mount(Stats, {
				props: {
					stats: null,
					statsStatus: 'pending',
					connectionState: 'connecting'
				},
				global: { plugins: [pinia], stubs: statsStubs }
			})

			expect(wrapper.text()).toContain('Waiting for live stats snapshot...')
			expect(wrapper.find('.stats-counters-stub').exists()).toBe(false)
			expect(wrapper.find('.stats-header-stub').text()).toBe('CPU Item:unknown')
		})

		it('ignores currentItem.stats when statsStatus is unavailable', () => {
			const store = useItemsStore()
			store.currentItem = {
				item_id: 'item-1',
				name: 'CPU Item',
				type: 'snmp',
				stats: makeStatsResponse(99, 500)
			} as unknown as IItem

			const wrapper = mount(Stats, {
				props: {
					stats: null,
					statsStatus: 'unavailable',
					connectionState: 'live'
				},
				global: { plugins: [pinia], stubs: statsStubs }
			})

			expect(wrapper.text()).toContain('Live stats are currently unavailable for this item.')
			expect(wrapper.find('.stats-header-stub').text()).toBe('CPU Item:unknown')
		})

		it('renders stats when props.stats is provided via WebSocket', () => {
			const store = useItemsStore()
			store.currentItem = {
				item_id: 'item-1',
				name: 'CPU Item',
				type: 'snmp',
				stats: makeStatsResponse(99, 500)
			} as unknown as IItem

			const wrapper = mount(Stats, {
				props: {
					stats: makeStatsResponse(12, 60),
					statsStatus: 'available',
					connectionState: 'live'
				},
				global: { plugins: [pinia], stubs: statsStubs }
			})

			expect(wrapper.find('.stats-header-stub').text()).toBe('CPU Item:ok')
			expect(wrapper.find('.stats-counters-stub').text()).toBe('12:60')
		})
	})

	describe('Table.vue', () => {
		it('ignores row.stats when getItemStatsEntry returns no stats and renders WS stats when present', async () => {
			const store = useItemsStore()
			const rowWithRestStats = {
				item_id: 'item-1',
				name: 'Disk Item',
				type: 'snmp',
				adm_status: 1,
				cluster_url: 'cluster-a',
				stats: makeStatsResponse(99, 500)
			} as unknown as IItems

			store.items = [rowWithRestStats]
			vi.spyOn(store, 'fetchItems').mockImplementation(async () => {
				store.items = [rowWithRestStats]
				return undefined
			})

			const getItemStatsEntryEmpty = vi.fn((): ItemStatsEntry | undefined => ({
				status: 'pending',
				stats: null
			}))

			const emptyWrapper = mount(ItemsTable, {
				props: {
					getItemStatsEntry: getItemStatsEntryEmpty
				},
				global: { plugins: [pinia], stubs: tableStubWithHealthSlots }
			})
			await flushPromises()

			const emptyRow = emptyWrapper.find('[data-testid="row-item-1"]')
			expect(emptyRow.text()).not.toContain('Checks:')
			expect(emptyRow.text()).not.toContain('99')
			expect(emptyRow.text()).not.toContain('Records:')

			const getItemStatsEntryWs = vi.fn((): ItemStatsEntry | undefined => ({
				status: 'available',
				stats: makeStatsResponse(7, 35)
			}))

			const wsWrapper = mount(ItemsTable, {
				props: {
					getItemStatsEntry: getItemStatsEntryWs
				},
				global: { plugins: [pinia], stubs: tableStubWithHealthSlots }
			})
			await flushPromises()

			const wsRow = wsWrapper.find('[data-testid="row-item-1"]')
			expect(wsRow.find('.health-col').text()).toContain('Checks:')
			expect(wsRow.find('.health-col').text()).toContain('7')
			expect(wsRow.find('.output-col').text()).toContain('Records:')
			expect(wsRow.find('.output-col').text()).toContain('35')
		})
	})
})
