// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import StatsMetricsGrid from '@/components/configuration/items/stats/StatsMetricsGrid.vue'

describe('StatsMetricsGrid', () => {
	it('displays Last Batch Size with records unit when isListener is true', () => {
		const formattedCount = (1234).toLocaleString()
		const wrapper = mount(StatsMetricsGrid, {
			props: {
				isListener: true,
				lastRecordCount: 1234
			}
		})

		expect(wrapper.text()).toContain('Last Batch Size')
		expect(wrapper.text()).toContain(`${formattedCount} records`)
		expect(wrapper.text()).not.toContain('rows')
	})

	it('displays 0 records when isListener is true and lastRecordCount is 0', () => {
		const wrapper = mount(StatsMetricsGrid, {
			props: {
				isListener: true,
				lastRecordCount: 0
			}
		})

		expect(wrapper.text()).toContain('Last Batch Size')
		expect(wrapper.text()).toContain('0 records')
	})

	it('displays "—" when isListener is true and lastRecordCount is null', () => {
		const wrapper = mount(StatsMetricsGrid, {
			props: {
				isListener: true,
				lastRecordCount: null
			}
		})

		expect(wrapper.text()).toContain('Last Batch Size')
		expect(wrapper.text()).toContain('—')
		expect(wrapper.text()).not.toContain('records')
	})

	it('displays 1 record (singular) when isListener is true and lastRecordCount is 1', () => {
		const wrapper = mount(StatsMetricsGrid, {
			props: {
				isListener: true,
				lastRecordCount: 1
			}
		})

		expect(wrapper.text()).toContain('Last Batch Size')
		expect(wrapper.text()).toContain('1 record')
		expect(wrapper.text()).not.toContain('1 records')
	})

	it('displays Last Duration / Lag for polled items', () => {
		const wrapper = mount(StatsMetricsGrid, {
			props: {
				isListener: false,
				lastDurationMs: 42
			}
		})

		expect(wrapper.text()).toContain('Last Duration / Lag')
		expect(wrapper.text()).toContain('42 ms')
	})
})
