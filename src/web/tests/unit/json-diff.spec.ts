// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { computeAlignedJsonDiff } from '@/app/helpers/json-diff.helper'

describe('computeAlignedJsonDiff', () => {
	it('returns all unchanged rows and no hunks for identical JSON objects', () => {
		const obj = { host: 'srv-1', port: 8080, tags: ['prod'] }
		const result = computeAlignedJsonDiff(obj, { ...obj })

		expect(result.hunks).toHaveLength(0)
		expect(result.addedCount).toBe(0)
		expect(result.removedCount).toBe(0)
		expect(result.modifiedCount).toBe(0)
		expect(
			result.rows.every((r) => r.left.type === 'unchanged' && r.right.type === 'unchanged')
		).toBe(true)
	})

	it('aligns added, removed, and modified lines with empty spacer rows and inline segments', () => {
		const before = {
			msg: 'old-value',
			drop_me: true,
			keep: 1,
			tail: 'same'
		}
		const after = {
			msg: 'new-value',
			keep: 1,
			extra_a: 'a',
			extra_b: 'b',
			tail: 'same'
		}

		const result = computeAlignedJsonDiff(before, after)

		expect(result.modifiedCount).toBeGreaterThan(0)
		expect(result.removedCount).toBeGreaterThan(0)
		expect(result.addedCount).toBeGreaterThan(0)
		expect(result.hunks.length).toBeGreaterThanOrEqual(2)

		const modifiedRow = result.rows.find((r) => r.left.type === 'modified')
		expect(modifiedRow).toBeDefined()
		expect(modifiedRow!.right.type).toBe('modified')
		expect(modifiedRow!.left.segments?.some((s) => s.highlight)).toBe(true)
		expect(modifiedRow!.right.segments?.some((s) => s.highlight)).toBe(true)

		const removedRow = result.rows.find((r) => r.left.type === 'removed')
		expect(removedRow).toBeDefined()
		expect(removedRow!.right.type).toBe('empty')
		expect(removedRow!.right.lineNumber).toBeNull()

		const addedRow = result.rows.find((r) => r.right.type === 'added')
		expect(addedRow).toBeDefined()
		expect(addedRow!.left.type).toBe('empty')
		expect(addedRow!.left.lineNumber).toBeNull()
	})

	it('preserves original key order so reordered keys are detected as diffs', () => {
		const before = { a: 1, b: 2 }
		const after = { b: 2, a: 1 }

		const result = computeAlignedJsonDiff(before, after)

		expect(result.hunks.length).toBeGreaterThan(0)
	})

	it('groups contiguous changed lines into a single hunk and separates non-contiguous changes', () => {
		const before = { k1: 'a', k2: 'same1', k3: 'same2', k4: 'b' }
		const after = { k1: 'x', k2: 'same1', k3: 'same2', k4: 'y' }

		const result = computeAlignedJsonDiff(before, after)

		expect(result.hunks).toHaveLength(2)
		expect(result.hunks[0]!.startRow).toBeLessThan(result.hunks[1]!.startRow)
	})

	it('handles undefined, null, and empty objects cleanly', () => {
		expect(() => computeAlignedJsonDiff(undefined, {})).not.toThrow()
		expect(() => computeAlignedJsonDiff(null, { a: 1 })).not.toThrow()

		const emptyToObj = computeAlignedJsonDiff({}, { a: 1 })
		expect(emptyToObj.addedCount).toBeGreaterThan(0)
		expect(emptyToObj.hunks.length).toBe(1)
	})

	it('skips inline word diff segments for very long modified lines', () => {
		const before = { payload: 'a'.repeat(1200) }
		const after = { payload: 'b'.repeat(1200) }

		const result = computeAlignedJsonDiff(before, after)
		const modifiedRow = result.rows.find((r) => r.left.type === 'modified')

		expect(modifiedRow).toBeDefined()
		expect(modifiedRow!.left.segments).toBeUndefined()
		expect(modifiedRow!.right.segments).toBeUndefined()
	})
})
