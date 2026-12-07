// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, vi } from 'vitest'
import { hydrateMissingById, hydrateMissingByList } from '@/app/helpers/selection-hydration.helper'

interface TestItem {
	id: string
	name: string
}

describe('selection-hydration.helper', () => {
	describe('hydrateMissingByList', () => {
		it('skips fetching when all selectedIds already exist', async () => {
			const fetchMissing = vi.fn()
			const base: TestItem[] = [{ id: '1', name: 'One' }]

			const result = await hydrateMissingByList({
				items: base,
				selectedIds: ['1'],
				getId: (i) => i.id,
				fetchMissing
			})

			expect(fetchMissing).not.toHaveBeenCalled()
			expect(result).toEqual(base)
		})

		it('fetches missing IDs, prepends unique items, and ignores duplicates', async () => {
			const fetchMissing = vi.fn().mockResolvedValue([
				{ id: '1', name: 'One Duplicate' },
				{ id: '2', name: 'Two' },
				{ id: '3', name: 'Three' }
			])

			const result = await hydrateMissingByList({
				items: [{ id: '1', name: 'One' }],
				selectedIds: ['1', '2', '3', ''],
				getId: (i) => i.id,
				fetchMissing
			})

			expect(fetchMissing).toHaveBeenCalledWith(['2', '3'])
			expect(result.map((i) => i.id)).toEqual(['2', '3', '1'])
		})

		it('enforces maxIds cap in hydrateMissingByList', async () => {
			const fetchMissing = vi.fn(async (ids: string[]) =>
				ids.map((id) => ({ id, name: `Item ${id}` }))
			)

			const result = await hydrateMissingByList({
				items: [{ id: '1', name: 'One' }],
				selectedIds: ['2', '3', '4', '5'],
				getId: (i) => i.id,
				fetchMissing,
				maxIds: 2
			})

			expect(fetchMissing).toHaveBeenCalledWith(['2', '3'])
			expect(result.map((i) => i.id)).toEqual(['2', '3', '1'])
		})

		it('returns base list unchanged when marked stale after fetch', async () => {
			const base: TestItem[] = [{ id: '1', name: 'One' }]
			const result = await hydrateMissingByList({
				items: base,
				selectedIds: ['2'],
				getId: (i) => i.id,
				fetchMissing: async () => [{ id: '2', name: 'Two' }],
				isStale: () => true
			})

			expect(result).toEqual(base)
		})

		it('deduplicates selectedIds and returns base list if fetchMissing throws', async () => {
			const base: TestItem[] = [{ id: '1', name: 'One' }]
			const fetchMissing = vi.fn().mockRejectedValue(new Error('network error'))

			const result = await hydrateMissingByList({
				items: base,
				selectedIds: ['2', '2', '3', '3'],
				getId: (i) => i.id,
				fetchMissing
			})

			expect(fetchMissing).toHaveBeenCalledWith(['2', '3'])
			expect(result).toEqual(base)
		})
	})

	describe('hydrateMissingById', () => {
		it('batches per-ID requests, ignores rejected/null entries, and prepends fulfilled items', async () => {
			const fetchById = vi.fn(async (id: string) => {
				if (id === 'bad') throw new Error('not found')
				if (id === 'empty') return null
				return { id, name: `Item ${id}` }
			})

			const result = await hydrateMissingById({
				items: [{ id: '1', name: 'One' }],
				selectedIds: ['1', '2', 'bad', 'empty', '3'],
				getId: (i) => i.id,
				fetchById,
				batchSize: 2
			})

			expect(fetchById).toHaveBeenCalledTimes(4)
			expect(result.map((i) => i.id)).toEqual(['2', '3', '1'])
		})

		it('aborts remaining batches when isStale becomes true', async () => {
			let stale = false
			const fetchById = vi.fn(async (id: string) => {
				stale = true
				return { id, name: `Item ${id}` }
			})

			const base: TestItem[] = [{ id: '1', name: 'One' }]
			const result = await hydrateMissingById({
				items: base,
				selectedIds: ['2', '3', '4'],
				getId: (i) => i.id,
				fetchById,
				batchSize: 2,
				isStale: () => stale
			})

			expect(fetchById).toHaveBeenCalledTimes(2)
			expect(result).toEqual(base)
		})

		it('deduplicates selectedIds and enforces maxIds cap', async () => {
			const fetchById = vi.fn(async (id: string) => ({ id, name: `Item ${id}` }))

			const result = await hydrateMissingById({
				items: [{ id: '1', name: 'One' }],
				selectedIds: ['2', '2', '3', '4', '5'],
				getId: (i) => i.id,
				fetchById,
				maxIds: 2
			})

			expect(fetchById).toHaveBeenCalledTimes(2)
			expect(fetchById).toHaveBeenNthCalledWith(1, '2')
			expect(fetchById).toHaveBeenNthCalledWith(2, '3')
			expect(result.map((i) => i.id)).toEqual(['2', '3', '1'])
		})

		it('clamps non-positive batchSize to 1 to prevent infinite loops', async () => {
			const fetchById = vi.fn(async (id: string) => ({ id, name: `Item ${id}` }))

			const result = await hydrateMissingById({
				items: [{ id: '1', name: 'One' }],
				selectedIds: ['2', '3'],
				getId: (i) => i.id,
				fetchById,
				batchSize: 0
			})

			expect(fetchById).toHaveBeenCalledTimes(2)
			expect(result.map((i) => i.id)).toEqual(['2', '3', '1'])
		})
	})
})
