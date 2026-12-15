// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useFilterSidebarDraft } from '@/composables/useFilterSidebarDraft'

interface TestFilter {
	status?: number
	tags?: string[]
	meta?: { env?: string }
}

function createEmpty(): TestFilter {
	return {
		status: undefined,
		tags: undefined,
		meta: undefined
	}
}

function normalize(value: TestFilter): TestFilter {
	return {
		status: value.status === 0 || value.status === 1 ? value.status : undefined,
		tags: value.tags?.length ? [...value.tags] : undefined,
		meta: value.meta?.env ? { env: value.meta.env } : undefined
	}
}

function isEqual(a: TestFilter, b: TestFilter): boolean {
	if (a.status !== b.status) return false
	if ((a.tags?.length ?? 0) !== (b.tags?.length ?? 0)) return false
	if (a.tags && b.tags && !a.tags.every((item, idx) => item === b.tags?.[idx])) return false
	return a.meta?.env === b.meta?.env
}

function hasValues(value: TestFilter): boolean {
	const normalized = normalize(value)
	return Boolean(
		normalized.status !== undefined || normalized.tags?.length || normalized.meta?.env
	)
}

describe('useFilterSidebarDraft', () => {
	it('syncs draft from appliedFilters on init and on external updates', async () => {
		const applied = ref<TestFilter>({ status: 1, tags: ['a'] })

		const { draft, hasPendingChanges, hasAnyFilter } = useFilterSidebarDraft({
			createEmpty,
			appliedFilters: () => applied.value,
			normalize,
			isEqual,
			hasValues,
			onApply: vi.fn(),
			onReset: vi.fn()
		})

		expect(draft.status).toBe(1)
		expect(draft.tags).toEqual(['a'])
		expect(hasPendingChanges.value).toBe(false)
		expect(hasAnyFilter.value).toBe(true)

		applied.value = { status: 0, tags: ['b', 'c'] }
		await nextTick()

		expect(draft.status).toBe(0)
		expect(draft.tags).toEqual(['b', 'c'])
		expect(hasPendingChanges.value).toBe(false)
	})

	it('preserves unapplied draft edits when appliedFilters re-emits an equal normalized value', async () => {
		const applied = ref<TestFilter>({ status: 1, tags: ['a'] })

		const { draft, hasPendingChanges } = useFilterSidebarDraft({
			createEmpty,
			appliedFilters: () => applied.value,
			normalize,
			isEqual,
			hasValues,
			onApply: vi.fn(),
			onReset: vi.fn()
		})

		draft.status = 0
		expect(hasPendingChanges.value).toBe(true)

		applied.value = { status: 1, tags: ['a'] }
		await nextTick()

		expect(draft.status).toBe(0)
		expect(hasPendingChanges.value).toBe(true)
	})

	it('applies normalized draft and closes mobile sheet only when mobileOpen is true', () => {
		const applied = ref<TestFilter>({})
		const isMobileOpen = ref(false)
		const onApplySpy = vi.fn()
		const onCloseMobileSpy = vi.fn()

		const { draft, onApply } = useFilterSidebarDraft({
			createEmpty,
			appliedFilters: () => applied.value,
			normalize,
			isEqual,
			hasValues,
			mobileOpen: () => isMobileOpen.value,
			onApply: onApplySpy,
			onReset: vi.fn(),
			onCloseMobile: onCloseMobileSpy
		})

		draft.status = 1
		draft.tags = []
		onApply()

		expect(onApplySpy).toHaveBeenCalledWith({
			status: 1,
			tags: undefined,
			meta: undefined
		})
		expect(onCloseMobileSpy).not.toHaveBeenCalled()

		isMobileOpen.value = true
		onApply()
		expect(onCloseMobileSpy).toHaveBeenCalledTimes(1)
	})

	it('resets draft, passes detached previousDraft to onReset, and supports syncFromApplied', () => {
		const applied = ref<TestFilter>({ status: 1, tags: ['applied'] })
		const onResetSpy = vi.fn()

		const { draft, hasPendingChanges, hasAnyFilter, onReset, syncFromApplied } =
			useFilterSidebarDraft({
				createEmpty,
				appliedFilters: () => applied.value,
				normalize,
				isEqual,
				hasValues,
				onApply: vi.fn(),
				onReset: onResetSpy
			})

		draft.tags = ['edited']
		expect(hasPendingChanges.value).toBe(true)

		syncFromApplied()
		expect(draft.tags).toEqual(['applied'])
		expect(hasPendingChanges.value).toBe(false)

		draft.tags = ['before-reset']
		onReset()

		expect(draft.status).toBeUndefined()
		expect(draft.tags).toBeUndefined()
		expect(hasAnyFilter.value).toBe(true)
		expect(onResetSpy).toHaveBeenCalledWith({
			status: 1,
			tags: ['before-reset'],
			meta: undefined
		})
	})

	it('isolates mutable array and plain-object references between lastSyncedApplied and draft even when normalize reuses references', async () => {
		const applied = ref<TestFilter>({
			status: 1,
			tags: ['host-1'],
			meta: { env: 'prod' }
		})

		const { draft, hasPendingChanges, syncFromApplied } = useFilterSidebarDraft({
			createEmpty,
			appliedFilters: () => applied.value,
			normalize: (value) => value,
			isEqual,
			hasValues,
			onApply: vi.fn(),
			onReset: vi.fn()
		})

		// Mutate draft arrays/objects in-place rather than replacing references
		draft.tags!.push('host-2')
		draft.meta!.env = 'staging'

		expect(hasPendingChanges.value).toBe(true)
		expect(applied.value.tags).toEqual(['host-1'])
		expect(applied.value.meta).toEqual({ env: 'prod' })

		// Re-emitting an equal applied value must still recognize the real applied state
		applied.value = { status: 1, tags: ['host-1'], meta: { env: 'prod' } }
		await nextTick()
		expect(draft.tags).toEqual(['host-1', 'host-2'])

		// Updating appliedFilters to a different value or calling syncFromApplied must restore cleanly
		syncFromApplied()
		expect(draft.tags).toEqual(['host-1'])
		expect(draft.meta).toEqual({ env: 'prod' })
		expect(hasPendingChanges.value).toBe(false)
	})

	it('closes mobile sheet on Reset only when mobileOpen is true and appliedFilters had active values', () => {
		const applied = ref<TestFilter>({ status: 1 })
		const isMobileOpen = ref(true)
		const onResetSpy = vi.fn(() => {
			applied.value = {}
		})
		const onCloseMobileSpy = vi.fn()

		const { draft, onReset } = useFilterSidebarDraft({
			createEmpty,
			appliedFilters: () => applied.value,
			normalize,
			isEqual,
			hasValues,
			mobileOpen: () => isMobileOpen.value,
			onApply: vi.fn(),
			onReset: onResetSpy,
			onCloseMobile: onCloseMobileSpy
		})

		// Applied filter exists and mobile sheet is open -> closes mobile sheet
		onReset()
		expect(onResetSpy).toHaveBeenCalledTimes(1)
		expect(onCloseMobileSpy).toHaveBeenCalledTimes(1)

		// Only unapplied draft edits exist and mobile sheet is open -> keeps sheet open
		draft.status = 0
		onReset()
		expect(onResetSpy).toHaveBeenCalledTimes(2)
		expect(onCloseMobileSpy).toHaveBeenCalledTimes(1)

		// Applied filter exists but mobile sheet is closed -> does not call onCloseMobile
		applied.value = { status: 1 }
		isMobileOpen.value = false
		onReset()
		expect(onResetSpy).toHaveBeenCalledTimes(3)
		expect(onCloseMobileSpy).toHaveBeenCalledTimes(1)
	})
})
