// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, ref } from 'vue'
import { isItemActive } from '@/app/helpers/item.helper'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'

export const FILTER_ALL = 'all'

export const STATUS_FILTER_OPTIONS = [
	{ label: 'All Statuses', value: FILTER_ALL },
	{ label: 'Active', value: 'active' },
	{ label: 'Inactive', value: 'inactive' }
]

/** Search and filters over the items of the pipeline that is open in the builder. */
export function usePipelineItemFilter() {
	const store = usePipelineBuildStore()

	const search = ref('')
	const hostFilter = ref(FILTER_ALL)
	const typeFilter = ref(FILTER_ALL)
	const statusFilter = ref(FILTER_ALL)

	function resetFilters() {
		search.value = ''
		hostFilter.value = FILTER_ALL
		typeFilter.value = FILTER_ALL
		statusFilter.value = FILTER_ALL
	}

	const itemHostNames = computed(() => {
		const names = new Map<string, string>()
		for (const item of store.pipelineItems) {
			if (item?.host_id && item.host_name) names.set(item.host_id, item.host_name)
		}
		return names
	})

	function getHostName(hostId?: string | null): string {
		if (!hostId) return ''
		return store.hostById.get(hostId)?.name || itemHostNames.value.get(hostId) || hostId
	}

	function getItemName(item: any): string {
		return item?.name || item?.resolved_name || item?.item_id || ''
	}

	function getItemHostName(item: any): string {
		return item?.host_name || getHostName(item?.host_id)
	}

	const hostOptions = computed(() => [
		{ label: 'All Hosts', value: FILTER_ALL },
		...(store.pipelineDetail?.host_ids || []).map((id) => ({
			label: getHostName(id),
			value: id
		}))
	])

	const typeOptions = computed(() => {
		const types = new Set<string>()
		for (const item of store.pipelineItems) if (item?.type) types.add(String(item.type))
		return [
			{ label: 'All Types', value: FILTER_ALL },
			...Array.from(types)
				.sort()
				.map((type) => ({ label: type, value: type }))
		]
	})

	const filteredItems = computed(() => {
		const query = search.value.trim().toLowerCase()
		return store.pipelineItems.filter((item) => {
			if (hostFilter.value !== FILTER_ALL && item.host_id !== hostFilter.value) return false
			if (typeFilter.value !== FILTER_ALL && item.type !== typeFilter.value) return false
			if (
				statusFilter.value !== FILTER_ALL &&
				isItemActive(item) !== (statusFilter.value === 'active')
			) {
				return false
			}
			return (
				!query ||
				getItemName(item).toLowerCase().includes(query) ||
				getItemHostName(item).toLowerCase().includes(query)
			)
		})
	})

	const filterKey = computed(() =>
		[search.value.trim(), hostFilter.value, typeFilter.value, statusFilter.value].join('\0')
	)

	return {
		search,
		hostFilter,
		typeFilter,
		statusFilter,
		resetFilters,
		hostOptions,
		typeOptions,
		filteredItems,
		filterKey,
		getItemName,
		getItemHostName
	}
}
