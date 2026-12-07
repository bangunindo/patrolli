// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { format } from 'date-fns'
import {
	DEFAULT_DATE_TIME_FORMAT,
	formatUtcDate,
	formatUtcDateTimeWithRelative,
	formatUtcTime,
	parseUtcDate
} from '@/app/helpers/date.helper'

describe('date.helper', () => {
	describe('parseUtcDate', () => {
		it('parses ISO UTC string with Z suffix', () => {
			const parsed = parseUtcDate('2026-11-24T10:43:15Z')
			expect(parsed).toBeInstanceOf(Date)
			expect(parsed?.toISOString()).toBe('2026-11-24T10:43:15.000Z')
		})

		it('treats naive timestamp without timezone as UTC', () => {
			const parsed = parseUtcDate('2026-11-24 10:43:15')
			expect(parsed).toBeInstanceOf(Date)
			expect(parsed?.toISOString()).toBe('2026-11-24T10:43:15.000Z')
		})

		it('parses numeric epoch milliseconds (number and string)', () => {
			const epoch = Date.UTC(2026, 10, 24, 10, 43, 15)
			expect(parseUtcDate(epoch)?.toISOString()).toBe('2026-11-24T10:43:15.000Z')
			expect(parseUtcDate(String(epoch))?.toISOString()).toBe('2026-11-24T10:43:15.000Z')
		})

		it('returns null for null, undefined, empty, or invalid inputs', () => {
			expect(parseUtcDate(null)).toBeNull()
			expect(parseUtcDate(undefined)).toBeNull()
			expect(parseUtcDate('')).toBeNull()
			expect(parseUtcDate('   ')).toBeNull()
			expect(parseUtcDate('not-a-date')).toBeNull()
		})
	})

	describe('formatUtcDate', () => {
		it('formats UTC input to local time using yyyy-MM-dd HH:mm:ss by default', () => {
			const iso = '2026-11-24T10:43:15Z'
			const expected = format(new Date(iso), DEFAULT_DATE_TIME_FORMAT)
			const result = formatUtcDate(iso)

			expect(DEFAULT_DATE_TIME_FORMAT).toBe('yyyy-MM-dd HH:mm:ss')
			expect(result).toBe(expected)
			expect(result).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
		})

		it('normalizes naive UTC timestamps to the same local time as Z-suffixed ISO', () => {
			expect(formatUtcDate('2026-11-24 10:43:15')).toBe(formatUtcDate('2026-11-24T10:43:15Z'))
		})

		it('supports custom format patterns and custom fallback', () => {
			const iso = '2026-11-24T10:43:15Z'
			expect(formatUtcDate(iso, 'HH:mm')).toBe(format(new Date(iso), 'HH:mm'))
			expect(formatUtcDate(null)).toBe('-')
			expect(formatUtcDate(undefined, undefined, 'Never')).toBe('Never')
			expect(formatUtcDate('invalid', undefined, 'Just now')).toBe('Just now')
		})
	})

	describe('formatUtcDateTimeWithRelative', () => {
		it('formats local date-time using yyyy-MM-dd HH:mm:ss with relative time in parentheses', () => {
			const iso = '2026-11-24T10:43:15Z'
			const result = formatUtcDateTimeWithRelative(iso)

			expect(result).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(.+\)$/)
			expect(result.startsWith(format(new Date(iso), DEFAULT_DATE_TIME_FORMAT))).toBe(true)
		})

		it('returns fallback for invalid or missing date', () => {
			expect(formatUtcDateTimeWithRelative(null)).toBe('—')
			expect(formatUtcDateTimeWithRelative(undefined, undefined, 'Not scheduled')).toBe(
				'Not scheduled'
			)
		})
	})

	describe('formatUtcTime', () => {
		it('formats local time using HH:mm:ss by default', () => {
			const iso = '2026-11-24T10:43:15Z'
			const result = formatUtcTime(iso)

			expect(result).toBe(format(new Date(iso), 'HH:mm:ss'))
			expect(result).toMatch(/^\d{2}:\d{2}:\d{2}$/)
		})

		it('returns fallback for null or invalid input', () => {
			expect(formatUtcTime(null)).toBe('—')
		})
	})
})
