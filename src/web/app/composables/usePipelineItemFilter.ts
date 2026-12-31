// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, ref, shallowRef, watch } from 'vue'
import itemsApi from '@/app/api/items.api'
import { isItemActive } from '@/app/helpers/item.helper'
import { fetchAllPages } from '@/app/helpers/pagination.helper'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import type { ItemHealthFilterState } from '@@/shared/constants/items.constant'

export const STATUS_FILTER_OPTIONS = [
	{ label: 'Active', value: 'active' },
	{ label: 'Inactive', value: 'inactive' }
]

/** Rendering an option for each of a pipeline's hosts would make the dropdown slow. */
const MAX_HOST_OPTIONS = 100
/** The host IDs are sent in the URL, whose length is limited. */
const HOSTS_PER_HEALTH_REQUEST = 100
const HEALTH_PAGE_SIZE = 1000

export type PipelineItemFilter = ReturnType<typeof usePipelineItemFilter>

/** Search and filters over the items of the pipeline that is open in the builder. */
export function usePipelineItemFilter() {
	const store = usePipelineBuildStore()

	const search = ref('')
	const hostFilter = ref('')
	const typeFilter = ref('')
	const statusFilter = ref('')
	const healthFilter = ref<ItemHealthFilterState[]>([])

	function resetFilters() {
		search.value = ''
		hostFilter.value = ''
		typeFilter.value = ''
		statusFilter.value = ''
		healthFilter.value = []
		hostOptionSearch.value = ''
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

	const hostOptionSearch = ref('')
	const hostOptions = computed(() => {
		const query = hostOptionSearch.value.trim().toLowerCase()
		const matches = (store.pipelineDetail?.host_ids || [])
			.map((id) => ({ label: getHostName(id), value: id, disabled: false }))
			.filter(({ label }) => !query || label.toLowerCase().includes(query))
		const hiddenCount = matches.length - MAX_HOST_OPTIONS
		if (hiddenCount <= 0) return matches
		return [
			...matches.slice(0, MAX_HOST_OPTIONS),
			{ label: `${hiddenCount} more, type to search`, value: '__more__', disabled: true }
		]
	})

	function searchHostOptions(query: string) {
		hostOptionSearch.value = query
	}

	// Only the nodes know the health of an item, so the matches come from the server.
	const healthMatches = shallowRef<Set<string> | null>(null)
	const healthLoading = ref(false)
	const healthError = ref(false)
	const unreachableNodeCount = ref(0)
	let healthSeq = 0

	async function loadHealthMatches() {
		const seq = ++healthSeq
		const states = [...healthFilter.value]
		const hostIds = [...(store.pipelineDetail?.host_ids || [])]
		healthMatches.value = null
		healthError.value = false
		unreachableNodeCount.value = 0
		healthLoading.value = states.length > 0
		if (states.length === 0) return

		const clusterUrls = store.clusterUrl ? [store.clusterUrl] : undefined
		const matches = new Set<string>()
		const unreachableNodes = new Set<string>()
		try {
			for (let i = 0; i < hostIds.length; i += HOSTS_PER_HEALTH_REQUEST) {
				const items = await fetchAllPages(
					async (limit, offset) => {
						const res = await itemsApi.getItemsByState(
							{
								states,
								host_ids: hostIds.slice(i, i + HOSTS_PER_HEALTH_REQUEST),
								limit,
								offset
							},
							clusterUrls
						)
						if (!res?.success) throw new Error('Failed to load items by state.')
						res.data.unreachable_nodes?.forEach((id) => unreachableNodes.add(id))
						return { items: res.data.items, total: res.data.total }
					},
					{ pageSize: HEALTH_PAGE_SIZE }
				)
				if (seq !== healthSeq) return
				for (const { item_id } of items) matches.add(item_id)
			}
			healthMatches.value = matches
			unreachableNodeCount.value = unreachableNodes.size
		} catch (err) {
			if (seq !== healthSeq) return
			console.error('Failed to filter items by health:', err)
			healthError.value = true
		} finally {
			if (seq === healthSeq) healthLoading.value = false
		}
	}

	watch(
		() =>
			healthFilter.value.length > 0
				? [...healthFilter.value, ...(store.pipelineDetail?.host_ids || [])].join()
				: '',
		loadHealthMatches
	)

	const typeOptions = computed(() => {
		const types = new Set<string>()
		for (const item of store.pipelineItems) if (item?.type) types.add(String(item.type))
		return Array.from(types)
			.sort()
			.map((type) => ({ label: type, value: type }))
	})

	const filteredItems = computed(() => {
		const query = search.value.trim().toLowerCase()
		return store.pipelineItems.filter((item) => {
			if (hostFilter.value && item.host_id !== hostFilter.value) return false
			if (typeFilter.value && item.type !== typeFilter.value) return false
			if (statusFilter.value && isItemActive(item) !== (statusFilter.value === 'active')) {
				return false
			}
			if (healthFilter.value.length > 0 && !healthMatches.value?.has(item.item_id)) {
				return false
			}
			return (
				!query ||
				getItemName(item).toLowerCase().includes(query) ||
				getItemHostName(item).toLowerCase().includes(query)
			)
		})
	})

	const activeFilterCount = computed(
		() =>
			[
				hostFilter.value,
				typeFilter.value,
				statusFilter.value,
				healthFilter.value.length
			].filter(Boolean).length
	)

	const filterKey = computed(() =>
		[
			search.value.trim(),
			hostFilter.value,
			typeFilter.value,
			statusFilter.value,
			...healthFilter.value
		].join('\0')
	)

	return {
		search,
		hostFilter,
		typeFilter,
		statusFilter,
		healthFilter,
		healthLoading,
		healthError,
		unreachableNodeCount,
		loadHealthMatches,
		searchHostOptions,
		resetFilters,
		hostOptions,
		typeOptions,
		filteredItems,
		activeFilterCount,
		filterKey,
		getItemName,
		getItemHostName
	}
}
