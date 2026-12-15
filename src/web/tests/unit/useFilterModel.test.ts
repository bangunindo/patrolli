// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, vi } from 'vitest'
import { reactive } from 'vue'
import { useFilterModel } from '@/composables/useFilterModel'

describe('useFilterModel', () => {
	it('normalizes statusModel values and suppresses no-op updates', () => {
		const filter = reactive<{ adm_status?: number }>({ adm_status: undefined })
		const onFilter = vi.fn()
		const { statusModel } = useFilterModel(filter, onFilter)
		const status = statusModel()

		expect(status.value).toBe('')

		status.value = ''
		expect(onFilter).not.toHaveBeenCalled()

		status.value = 1
		expect(filter.adm_status).toBe(1)
		expect(status.value).toBe(1)
		expect(onFilter).toHaveBeenCalledTimes(1)

		status.value = 1
		expect(onFilter).toHaveBeenCalledTimes(1)

		status.value = 0
		expect(filter.adm_status).toBe(0)
		expect(onFilter).toHaveBeenCalledTimes(2)

		status.value = ''
		expect(filter.adm_status).toBeUndefined()
		expect(onFilter).toHaveBeenCalledTimes(3)
	})

	it('trims stringModel and optionalStringModel values and maps empty strings to undefined', () => {
		const filter = reactive<{ monitored_by?: string; labels?: string }>({
			monitored_by: undefined,
			labels: undefined
		})
		const onFilter = vi.fn()
		const { stringModel, optionalStringModel } = useFilterModel(filter, onFilter)
		const node = stringModel('monitored_by')
		const labels = optionalStringModel('labels')

		expect(node.value).toBe('')
		expect(labels.value).toBeUndefined()

		node.value = '   '
		expect(filter.monitored_by).toBeUndefined()
		expect(onFilter).not.toHaveBeenCalled()

		node.value = ' node-1 '
		expect(filter.monitored_by).toBe('node-1')
		expect(onFilter).toHaveBeenCalledTimes(1)

		labels.value = '{"env":"prod"}'
		expect(filter.labels).toBe('{"env":"prod"}')
		expect(onFilter).toHaveBeenCalledTimes(2)

		labels.value = '  '
		expect(filter.labels).toBeUndefined()
		expect(onFilter).toHaveBeenCalledTimes(3)
	})

	it('handles arrayModel shallow equality and invokes onChange synchronously before onFilter', () => {
		const filter = reactive<{ host_ids?: string[]; endpoint_ids?: string[] }>({
			host_ids: undefined,
			endpoint_ids: ['ep-1', 'ep-2']
		})
		const order: string[] = []
		const onFilter = vi.fn(() => {
			order.push(`onFilter:${JSON.stringify(filter.endpoint_ids)}`)
		})
		const onChange = vi.fn((next?: string[], prev?: string[]) => {
			order.push(`onChange:${JSON.stringify(prev)}->${JSON.stringify(next)}`)
			if (next?.includes('host-1')) {
				filter.endpoint_ids = ['ep-1']
			}
		})

		const { arrayModel } = useFilterModel(filter, onFilter)
		const hostIds = arrayModel('host_ids', { onChange })

		expect(hostIds.value).toEqual([])

		hostIds.value = []
		expect(onChange).not.toHaveBeenCalled()
		expect(onFilter).not.toHaveBeenCalled()

		hostIds.value = ['host-1']
		expect(filter.host_ids).toEqual(['host-1'])
		expect(filter.endpoint_ids).toEqual(['ep-1'])
		expect(order).toEqual(['onChange:undefined->["host-1"]', 'onFilter:["ep-1"]'])

		hostIds.value = ['host-1']
		expect(onChange).toHaveBeenCalledTimes(1)
		expect(onFilter).toHaveBeenCalledTimes(1)

		hostIds.value = []
		expect(filter.host_ids).toBeUndefined()
		expect(onChange).toHaveBeenCalledTimes(2)
		expect(onFilter).toHaveBeenCalledTimes(2)
	})

	it('updates filter state when onFilter callback is omitted', () => {
		const filter = reactive<{
			adm_status?: number
			monitored_by?: string
			labels?: string
			types?: string[]
		}>({})

		const { statusModel, stringModel, optionalStringModel, arrayModel } = useFilterModel(filter)
		const status = statusModel()
		const node = stringModel('monitored_by')
		const labels = optionalStringModel('labels')
		const types = arrayModel('types')

		status.value = 1
		node.value = ' node-1 '
		labels.value = '{"env":"prod"}'
		types.value = ['snmp']

		expect(filter).toEqual({
			adm_status: 1,
			monitored_by: 'node-1',
			labels: '{"env":"prod"}',
			types: ['snmp']
		})
	})
})
