// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest'
import {
	areLabelsJsonEqual,
	areStringArraysEqual,
	countActiveSidebarFilters,
	normalizeAdmStatus,
	normalizeLabelsJson,
	normalizeStringArray
} from '@/app/helpers/filter.helper'

describe('Filter Helpers', () => {
	it('should normalize adm_status, string arrays, and labels JSON consistently', () => {
		expect(normalizeAdmStatus(0)).toBe(0)
		expect(normalizeAdmStatus(1)).toBe(1)
		expect(normalizeAdmStatus(2)).toBeUndefined()
		expect(normalizeAdmStatus(undefined)).toBeUndefined()

		const original = ['a', 'b']
		const copied = normalizeStringArray(original)
		expect(copied).toEqual(['a', 'b'])
		expect(copied).not.toBe(original)
		expect(normalizeStringArray([])).toBeUndefined()
		expect(normalizeStringArray(undefined)).toBeUndefined()

		expect(normalizeLabelsJson('  {"env":"prod"}  ')).toBe('{"env":"prod"}')
		expect(normalizeLabelsJson('   ')).toBeUndefined()
		expect(normalizeLabelsJson('{}')).toBeUndefined()
		expect(normalizeLabelsJson('invalid-json')).toBeUndefined()
	})

	it('should compare string arrays and labels JSON independent of key or item order', () => {
		expect(areStringArraysEqual(undefined, [])).toBe(true)
		expect(areStringArraysEqual(['b', 'a'], ['a', 'b'])).toBe(true)
		expect(areStringArraysEqual(['a'], ['a', 'b'])).toBe(false)
		expect(areStringArraysEqual(['a', 'b'], ['a', 'c'])).toBe(false)

		expect(areLabelsJsonEqual(undefined, '  ')).toBe(true)
		expect(areLabelsJsonEqual('{}', undefined)).toBe(true)
		expect(areLabelsJsonEqual('invalid-json', undefined)).toBe(true)
		expect(areLabelsJsonEqual('{}', 'invalid-json')).toBe(true)
		expect(
			areLabelsJsonEqual('{"env":"prod","tier":"api"}', '{"tier":"api","env":"prod"}')
		).toBe(true)
		expect(areLabelsJsonEqual('{"env":"prod"}', '{"env":"staging"}')).toBe(false)
		expect(areLabelsJsonEqual('{"env":"prod"}', undefined)).toBe(false)
	})

	it('should count active sidebar filters exhaustively and reject unknown keys at compile time', () => {
		expect(
			countActiveSidebarFilters({
				monitored_by: '  ',
				adm_status: 2,
				states: [],
				types: [],
				host_ids: [],
				endpoint_ids: [],
				listener_ids: [],
				template_ids: [],
				labels: 'invalid-json'
			})
		).toBe(0)

		expect(
			countActiveSidebarFilters({
				monitored_by: 'node-1',
				adm_status: 1,
				states: ['online'],
				types: ['snmp'],
				host_ids: ['h-1'],
				endpoint_ids: ['e-1'],
				listener_ids: ['l-1'],
				template_ids: ['t-1'],
				labels: '{"env":"prod"}'
			})
		).toBe(9)

		// @ts-expect-error unregistered sidebar filter keys must fail type-checking
		countActiveSidebarFilters({ adm_status: 1, unknown_key: 'x' })
	})
})
