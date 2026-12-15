// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, reactive, toRaw, watch } from 'vue'

export interface UseFilterSidebarDraftOptions<T extends Record<string, any>> {
	createEmpty: () => T
	appliedFilters: () => T
	normalize: (value: T) => T
	isEqual: (a: T, b: T) => boolean
	hasValues: (value: T) => boolean
	mobileOpen?: () => boolean
	onApply: (normalized: T) => void
	onReset: (previousDraft: T) => void
	onCloseMobile?: () => void
}

function cloneFilterValue<V>(value: V): V {
	const raw = toRaw(value)
	if (Array.isArray(raw)) {
		return raw.map((item) => cloneFilterValue(item)) as unknown as V
	}
	if (
		raw !== null &&
		typeof raw === 'object' &&
		Object.getPrototypeOf(raw) === Object.prototype
	) {
		const copy: Record<string, unknown> = {}
		for (const [key, entry] of Object.entries(raw)) {
			copy[key] = cloneFilterValue(entry)
		}
		return copy as V
	}
	return raw
}

export function useFilterSidebarDraft<T extends Record<string, any>>(
	options: UseFilterSidebarDraftOptions<T>
) {
	const draft = reactive(options.createEmpty()) as T
	let lastSyncedApplied: T | undefined

	function syncDraftFromApplied(source: T) {
		const normalized = options.normalize(source)
		lastSyncedApplied = cloneFilterValue(normalized)
		Object.assign(draft, options.createEmpty(), cloneFilterValue(normalized))
	}

	watch(
		options.appliedFilters,
		(next) => {
			const normalizedNext = options.normalize(next)
			if (
				lastSyncedApplied !== undefined &&
				options.isEqual(normalizedNext, lastSyncedApplied)
			) {
				return
			}
			syncDraftFromApplied(normalizedNext)
		},
		{ immediate: true, deep: true }
	)

	const hasPendingChanges = computed(
		() =>
			!options.isEqual(options.normalize(draft), options.normalize(options.appliedFilters()))
	)

	const hasAnyFilter = computed(
		() => options.hasValues(draft) || options.hasValues(options.appliedFilters())
	)

	function syncFromApplied() {
		syncDraftFromApplied(options.appliedFilters())
	}

	function resetDraft(): T {
		const previousDraft = cloneFilterValue(options.normalize(draft))
		Object.assign(draft, options.createEmpty())
		return previousDraft
	}

	function onApply() {
		options.onApply(options.normalize(draft))
		if (options.mobileOpen?.()) {
			options.onCloseMobile?.()
		}
	}

	function onReset() {
		const hadAppliedFilter = options.hasValues(options.appliedFilters())
		const previousDraft = resetDraft()
		options.onReset(previousDraft)
		if (hadAppliedFilter && options.mobileOpen?.()) {
			options.onCloseMobile?.()
		}
	}

	return {
		draft,
		hasPendingChanges,
		hasAnyFilter,
		syncFromApplied,
		resetDraft,
		onApply,
		onReset
	}
}
