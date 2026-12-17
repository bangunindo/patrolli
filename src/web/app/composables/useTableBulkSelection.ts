// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, ref, type Ref } from 'vue'

export interface IUseTableBulkSelectionOptions<T> {
	items: () => T[]
	totalRecords: () => number
	getKey: (item: T) => string
	fetchAllMatching: () => Promise<T[]>
}

export function useTableBulkSelection<T>(options: IUseTableBulkSelectionOptions<T>) {
	const selectedItems = ref<T[]>([]) as Ref<T[]>
	const selectAllPages = ref<boolean>(false)
	const excludedKeys = ref<Set<string>>(new Set())

	const effectiveSelectedCount = computed(() => {
		if (selectAllPages.value) {
			return Math.max(0, options.totalRecords() - excludedKeys.value.size)
		}
		return selectedItems.value.length
	})

	const showSelectAllButton = computed(() => {
		const total = options.totalRecords()
		return total > 0 && effectiveSelectedCount.value > 0 && effectiveSelectedCount.value < total
	})

	const selectionScopeLabel = computed(() => {
		if (selectAllPages.value) {
			return 'all pages'
		}
		const currentItems = options.items()
		const currentPageKeys = new Set(currentItems.map(options.getKey))
		const hasOffPageSelection = selectedItems.value.some(
			(item) => !currentPageKeys.has(options.getKey(item))
		)
		const total = options.totalRecords()
		if (
			hasOffPageSelection ||
			(total > currentItems.length && selectedItems.value.length >= total)
		) {
			return 'all pages'
		}
		return 'this page'
	})

	function clearSelection() {
		selectAllPages.value = false
		excludedKeys.value = new Set()
		selectedItems.value = []
	}

	function selectAll() {
		selectAllPages.value = true
		excludedKeys.value = new Set()
		selectedItems.value = [...options.items()]
	}

	function onUpdateSelected(nextSelected: T[]) {
		if (!selectAllPages.value) {
			selectedItems.value = nextSelected
			return
		}

		const nextKeys = new Set(nextSelected.map(options.getKey))
		const nextExcluded = new Set(excludedKeys.value)

		options.items().forEach((item) => {
			const key = options.getKey(item)
			if (nextKeys.has(key)) {
				nextExcluded.delete(key)
			} else {
				nextExcluded.add(key)
			}
		})

		if (options.totalRecords() - nextExcluded.size <= 0) {
			clearSelection()
			return
		}

		excludedKeys.value = nextExcluded
		selectedItems.value = options
			.items()
			.filter((item) => !nextExcluded.has(options.getKey(item)))
	}

	function syncWithCurrentItems() {
		const currentItems = options.items()
		if (selectAllPages.value) {
			if (options.totalRecords() - excludedKeys.value.size <= 0) {
				clearSelection()
				return
			}
			selectedItems.value = currentItems.filter(
				(item) => !excludedKeys.value.has(options.getKey(item))
			)
			return
		}
		const currentByKey = new Map(currentItems.map((item) => [options.getKey(item), item]))
		selectedItems.value = selectedItems.value.map(
			(item) => currentByKey.get(options.getKey(item)) ?? item
		)
	}

	function removeKey(targetKey: string) {
		selectedItems.value = selectedItems.value.filter(
			(item) => options.getKey(item) !== targetKey
		)
		if (excludedKeys.value.has(targetKey)) {
			const nextExcluded = new Set(excludedKeys.value)
			nextExcluded.delete(targetKey)
			excludedKeys.value = nextExcluded
		}
	}

	function removeKeysByPredicate(predicate: (key: string) => boolean) {
		selectedItems.value = selectedItems.value.filter((item) => !predicate(options.getKey(item)))
		let changed = false
		const nextExcluded = new Set<string>()
		for (const key of excludedKeys.value) {
			if (predicate(key)) {
				changed = true
			} else {
				nextExcluded.add(key)
			}
		}
		if (changed) {
			excludedKeys.value = nextExcluded
		}
	}

	function narrowToItems(items: T[]) {
		selectAllPages.value = false
		excludedKeys.value = new Set()
		selectedItems.value = items
	}

	async function resolveTargets(): Promise<T[]> {
		if (!selectAllPages.value) {
			return [...selectedItems.value]
		}
		const all = await options.fetchAllMatching()
		return all.filter((item) => !excludedKeys.value.has(options.getKey(item)))
	}

	return {
		selectedItems,
		selectAllPages,
		effectiveSelectedCount,
		showSelectAllButton,
		selectionScopeLabel,
		clearSelection,
		selectAll,
		onUpdateSelected,
		syncWithCurrentItems,
		removeKey,
		removeKeysByPredicate,
		narrowToItems,
		resolveTargets
	}
}
