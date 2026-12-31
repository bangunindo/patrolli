// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import itemsApi from '@/app/api/items.api'

import endpointsApi from '@/app/api/endpoints.api'
import hostsApi from '@/app/api/hosts.api'
import listenerApi from '@/app/api/listeners.api'
import nodesApi from '@/app/api/nodes.api'
import templatesApi from '@/app/api/templates.api'
import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import { mapExecuteNowError } from '@/app/helpers/item.helper'
import { hydrateMissingById, hydrateMissingByList } from '@/app/helpers/selection-hydration.helper'
import type { ItemHealthFilterState } from '@@/shared/constants/items.constant'
import type { TAdmStatus } from '@@/shared/types/api.type'
import { FormMode } from '@@/shared/types/app.type'
import type { IClusterNodeSelect } from '@@/shared/types/cluster.type'
import type { IEndpointSelect } from '@@/shared/types/endpoint.type'
import type { IHostSelect } from '@@/shared/types/host.type'
import {
	ItemType,
	type IExecuteNowResult,
	type IItem,
	type IItemByStateListParams,
	type IItemFilterState,
	type IItemForm,
	type IItemIpStats,
	type IItemIpStatsParams,
	type IItems
} from '@@/shared/types/item.type'
import type { IListenerSelect } from '@@/shared/types/listener.type'
import type { ITemplateSelect } from '@@/shared/types/template.type'

const BULK_EXECUTE_CONCURRENCY = 5

export const useItemsStore = defineStore(
	'items',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<IItemFilterState>({
			name: undefined,
			adm_status: undefined,
			monitored_by: undefined,
			labels: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined,
			types: undefined,
			host_ids: undefined,
			listener_ids: undefined,
			endpoint_ids: undefined,
			template_ids: undefined,
			states: undefined,
			exclusivity: ['host', 'template_on_host']
		})

		const items = ref<IItems[]>([])
		const currentItem = ref<IItem | null>(null)
		const loading = reactive({
			table: false,
			form: false,
			execute: false,
			nodes: false,
			hosts: false,
			endpoints: false,
			listeners: false,
			filterTemplates: false,
			ipStats: false
		})
		const error = ref<string | null>(null)
		const tableError = ref<string | null>(null)
		const selection = reactive<{
			nodes: IClusterNodeSelect[]
			hosts?: IHostSelect[]
			templates?: ITemplateSelect[]
			filterTemplates: ITemplateSelect[]
			types?: any[]
			endpoints?: IEndpointSelect[]
			listeners?: IListenerSelect[]
		}>({
			nodes: [],
			hosts: undefined,
			templates: undefined,
			filterTemplates: [],
			types: Object.entries(ItemType).map(([key, value]) => ({
				label: key,
				value: value
			})),
			endpoints: undefined,
			listeners: undefined
		})

		let tableRequestId = 0
		let nodesRequestId = 0
		let filterTemplatesRequestId = 0
		const selectionRequestIds = { hosts: 0, endpoints: 0, listeners: 0 }

		const resetFilter = () => {
			tableRequestId++
			nodesRequestId++
			filterTemplatesRequestId++
			selectionRequestIds.hosts++
			selectionRequestIds.endpoints++
			selectionRequestIds.listeners++
			filter.name = undefined
			filter.adm_status = undefined
			filter.monitored_by = undefined
			filter.labels = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.types = undefined
			filter.host_ids = undefined
			filter.listener_ids = undefined
			filter.endpoint_ids = undefined
			filter.template_ids = undefined
			filter.states = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			pagination.totalRecords = 0
			items.value = []
			selection.nodes = []
			selection.filterTemplates = []
			selection.hosts = undefined
			selection.endpoints = undefined
			selection.listeners = undefined
			tableError.value = null
			loading.table = false
			loading.nodes = false
			loading.filterTemplates = false
			loading.hosts = false
			loading.endpoints = false
			loading.listeners = false
			loading.ipStats = false
		}

		const fetchFilterTemplates = async (
			clusterURLs?: string[],
			search?: string,
			selectedIds?: string[]
		) => {
			const requestId = ++filterTemplatesRequestId
			loading.filterTemplates = true

			try {
				const trimmed = search?.trim()
				const query = { limit: 100, ...(trimmed ? { name: trimmed } : {}) }
				const response = await templatesApi.getTemplates(query, clusterURLs)
				if (requestId !== filterTemplatesRequestId) return
				if (response?.success) {
					const hydrated = await hydrateMissingById({
						items: response.data.templates,
						selectedIds,
						getId: (t) => t.template_id,
						fetchById: async (id) => {
							const res = await templatesApi.getTemplateById(id, clusterURLs)
							return res?.success ? res.data : null
						},
						isStale: () => requestId !== filterTemplatesRequestId
					})
					if (requestId !== filterTemplatesRequestId) return

					selection.filterTemplates = hydrated.map((template) => ({
						...template,
						value: template.template_id,
						label: template.name
					}))
				}
			} catch (err: any) {
				if (requestId !== filterTemplatesRequestId) return
				console.error('Failed to fetch templates:', err)
			} finally {
				if (requestId === filterTemplatesRequestId) {
					loading.filterTemplates = false
				}
			}
		}

		const fetchNodes = async (clusterURLs?: string[]) => {
			const requestId = ++nodesRequestId
			loading.nodes = true

			try {
				const response = await nodesApi.getNodes(clusterURLs)
				if (requestId !== nodesRequestId) return
				if (response?.success) {
					selection.nodes = response.data.nodes.map((node) => ({
						...node,
						value: node.node_id,
						label: node.name
					}))
				}
			} catch (err: any) {
				if (requestId !== nodesRequestId) return
				console.error('Failed to fetch nodes:', err)
			} finally {
				if (requestId === nodesRequestId) {
					loading.nodes = false
				}
			}
		}

		const buildByStateParams = (states: ItemHealthFilterState[]): IItemByStateListParams => {
			const params: IItemByStateListParams = {
				states: [...states]
			}
			const trimmedName = filter.name?.trim()
			if (trimmedName) params.name = trimmedName
			if (filter.monitored_by) params.monitored_by = filter.monitored_by
			if (filter.types?.length) params.types = filter.types
			if (filter.host_ids?.length) params.host_ids = filter.host_ids
			if (filter.endpoint_ids?.length) params.endpoint_ids = filter.endpoint_ids
			if (filter.listener_ids?.length) params.listener_ids = filter.listener_ids
			if (filter.limit !== undefined) params.limit = filter.limit
			if (filter.offset !== undefined) params.offset = filter.offset
			return params
		}

		const fetchItems = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			loading.table = true
			error.value = null
			tableError.value = null

			try {
				const { states, ...listParams } = filter
				const response = states?.length
					? await itemsApi.getItemsByState(buildByStateParams(states), clusterURLs)
					: await itemsApi.getItems(listParams, clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					items.value = response.data.items
					pagination.totalRecords = response.data.total ?? 0
				} else {
					tableError.value = 'Failed to fetch items'
					error.value = tableError.value
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				tableError.value = err.message || 'Failed to fetch items'
				error.value = tableError.value
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingItems = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<IItems[]> =>
			fetchAllMatchingEntities<IItems>({
				batchSize,
				defaultError: 'Failed to fetch all matching items',
				getId: (i) => i.item_id,
				getClusterUrl: (i) => i.cluster_url,
				fetchPage: async (offset, limit) => {
					const { states, ...listParams } = filter
					const requestConfig = {
						suppressErrorToast: true,
						rethrowErrors: true
					}
					const response = states?.length
						? await itemsApi.getItemsByState(
								{ ...buildByStateParams(states), limit, offset },
								clusterURLs,
								requestConfig
							)
						: await itemsApi.getItems(
								{ ...listParams, limit, offset },
								clusterURLs,
								requestConfig
							)
					return {
						success: response?.success,
						items: response?.data?.items ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const bulkUpdateItemStatus = async (
			targetItems: IItems[],
			admStatus: TAdmStatus,
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IItems>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems,
				idKey: 'item_id',
				getId: (i) => i.item_id,
				getClusterUrl: (i) => i.cluster_url,
				defaultError: 'Failed to update item status',
				executeBatch: (batch) =>
					itemsApi.bulkUpdateItemStatus(
						{
							items: batch.map((item) => ({
								item_id: item.item_id,
								adm_status: admStatus,
								...(item.cluster_url ? { cluster_url: item.cluster_url } : {})
							}))
						},
						{
							suppressSuccessToast: true,
							suppressErrorToast: true,
							rethrowErrors: true
						}
					),
				onProgress
			})

			if (succeeded.length > 0) {
				const matches = createClusterEntityMatcher(
					succeeded,
					(i) => i.item_id,
					(i) => i.cluster_url
				)
				items.value = items.value.map((i) =>
					matches(i) ? { ...i, adm_status: admStatus } : i
				)
			}

			return { succeeded, failed }
		}

		const bulkDeleteItems = async (
			targetItems: IItems[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IItems>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems,
				idKey: 'item_id',
				getId: (i) => i.item_id,
				getClusterUrl: (i) => i.cluster_url,
				defaultError: 'Failed to delete item',
				executeBatch: (batch) =>
					itemsApi.bulkDeleteItems(
						{
							items: batch.map((item) => ({
								item_id: item.item_id,
								...(item.cluster_url ? { cluster_url: item.cluster_url } : {})
							}))
						},
						{
							suppressSuccessToast: true,
							suppressErrorToast: true,
							rethrowErrors: true
						}
					),
				onProgress
			})

			if (succeeded.length > 0) {
				const matches = createClusterEntityMatcher(
					succeeded,
					(i) => i.item_id,
					(i) => i.cluster_url
				)
				items.value = items.value.filter((i) => !matches(i))
			}

			return { succeeded, failed }
		}

		const fetchTemplates = async (clusterURLs?: string[]) => {
			loading.form = true
			error.value = null

			try {
				const response = await templatesApi.getTemplates({ limit: 100 }, clusterURLs)
				if (response?.success) {
					selection.templates = response.data.templates.map((template) => ({
						...template,
						value: template.template_id,
						label: template.name
					}))
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch templates'
			} finally {
				loading.form = false
			}
		}

		const fetchSelection = async <T>(
			key: 'hosts' | 'endpoints' | 'listeners',
			search: string | undefined,
			fetcher: (
				query: { limit: number; name?: string },
				isStale: () => boolean
			) => Promise<T[] | null>,
			onSuccess: (data: T[]) => void,
			fallbackError: string
		) => {
			const requestId = ++selectionRequestIds[key]
			const isStale = () => requestId !== selectionRequestIds[key]
			loading[key] = true

			try {
				const trimmed = search?.trim()
				const query = { limit: 100, ...(trimmed ? { name: trimmed } : {}) }
				const data = await fetcher(query, isStale)
				if (isStale()) return
				if (data) onSuccess(data)
			} catch (err: any) {
				if (isStale()) return
				console.error(fallbackError, err)
			} finally {
				if (!isStale()) {
					loading[key] = false
				}
			}
		}

		const fetchHosts = (clusterURLs?: string[], search?: string, selectedIds?: string[]) =>
			fetchSelection(
				'hosts',
				search,
				async (query, isStale) => {
					const response = await hostsApi.getHosts(query, clusterURLs)
					if (isStale() || !response?.success) return null
					return hydrateMissingByList({
						items: response.data.hosts,
						selectedIds,
						getId: (h) => h.host_id,
						fetchMissing: async (missingIds) => {
							const selectedRes = await hostsApi.getHosts(
								{ host_ids: missingIds, limit: missingIds.length },
								clusterURLs
							)
							return selectedRes?.success ? selectedRes.data.hosts : null
						},
						isStale
					})
				},
				(hosts) => {
					selection.hosts = hosts.map((host) => ({
						...host,
						value: host.host_id,
						label: host.name
					}))
				},
				'Failed to fetch hosts'
			)

		const fetchEndpoints = (
			clusterURLs?: string[],
			search?: string,
			hostIds?: string[],
			selectedIds?: string[]
		) =>
			fetchSelection(
				'endpoints',
				search,
				async (query, isStale) => {
					const response = await endpointsApi.getEndpoints(
						{ ...query, ...(hostIds?.length ? { host_ids: hostIds } : {}) },
						clusterURLs
					)
					if (isStale() || !response?.success) return null
					return hydrateMissingByList({
						items: response.data.endpoints,
						selectedIds,
						getId: (e) => e.endpoint_id,
						fetchMissing: async (missingIds) => {
							const selectedRes = await endpointsApi.getEndpoints(
								{ endpoint_ids: missingIds, limit: missingIds.length },
								clusterURLs
							)
							return selectedRes?.success ? selectedRes.data.endpoints : null
						},
						isStale
					})
				},
				(endpoints) => {
					selection.endpoints = endpoints.map((endpoint) => ({
						...endpoint,
						value: endpoint.endpoint_id,
						label: endpoint.name
					}))
				},
				'Failed to fetch endpoints'
			)

		const fetchListeners = (clusterURLs?: string[], search?: string, selectedIds?: string[]) =>
			fetchSelection(
				'listeners',
				search,
				async (query, isStale) => {
					const response = await listenerApi.getListeners(query, clusterURLs)
					if (isStale() || !response?.success) return null
					return hydrateMissingByList({
						items: response.data.listeners,
						selectedIds,
						getId: (l) => l.listener_id,
						fetchMissing: async (missingIds) => {
							const selectedRes = await listenerApi.getListeners(
								{ listener_ids: missingIds, limit: missingIds.length },
								clusterURLs
							)
							return selectedRes?.success ? selectedRes.data.listeners : null
						},
						isStale
					})
				},
				(listeners) => {
					selection.listeners = listeners.map((listener) => ({
						...listener,
						value: listener.listener_id,
						label: listener.name
					}))
				},
				'Failed to fetch listeners'
			)

		const createItemForHost = async (
			hostId: string,
			payload?: IItemForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.createItemForHost(hostId, payload, clusterURLs)
				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create item'
				throw err
			} finally {
				loading.form = false
			}
		}

		const createItemForTemplate = async (
			templateId: string,
			payload?: IItemForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.createItemForTemplate(
					templateId,
					payload,
					clusterURLs
				)
				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create item'
				throw err
			} finally {
				loading.form = false
			}
		}

		// Keeps a slow detail response from replacing the item of a newer detail or form
		let itemRequestId = 0
		const fetchItemById = async (itemId: string, clusterURLs?: string[]) => {
			const requestId = ++itemRequestId
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.getItemById(itemId, clusterURLs)
				if (response?.success) {
					if (requestId === itemRequestId) {
						currentItem.value = response.data ?? null
					}
					return response.data
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch item'
			} finally {
				loading.form = false
			}
		}

		const updateItemHost = async (
			itemId: string,
			payload: IItemForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.updateItemHost(itemId, payload, clusterURLs)

				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update item'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateItemApliedTemplate = async (
			itemId: string,
			payload: IItemForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.updateItemApliedTemplate(
					itemId,
					payload,
					clusterURLs
				)

				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update item'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateItemTemplate = async (itemId: string, payload: any, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.updateItemTemplate(itemId, payload, clusterURLs)

				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update item'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteItem = async (itemId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.deleteItem(itemId, clusterURLs)
				if (response && response.success) {
					await fetchItems()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete item'
				throw err
			} finally {
				loading.form = false
			}
		}

		const itemsModalShow = ref<boolean>(false)
		const itemsFormMode = ref<FormMode>(FormMode.ADD)
		const toggleItemsModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			item: IItem | null = null
		) => {
			itemRequestId++
			itemsModalShow.value = value
			itemsFormMode.value = formMode
			currentItem.value = item
		}

		const itemsTemplateModalShow = ref<boolean>(false)
		const toggleItemsTemplateModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			item: IItem | null = null
		) => {
			itemRequestId++
			itemsFormMode.value = formMode
			currentItem.value = item
			itemsTemplateModalShow.value = value
		}

		const executeModalShow = ref<boolean>(false)
		const executeTargetItem = ref<IItem | IItems | null>(null)
		let executeCloseTimer: ReturnType<typeof setTimeout> | null = null
		const openExecuteModal = (item: IItem | IItems | null) => {
			if (!item) return
			if (executeCloseTimer) {
				clearTimeout(executeCloseTimer)
				executeCloseTimer = null
			}
			executeTargetItem.value = item
			executeModalShow.value = true
		}
		const closeExecuteModal = (immediate = false) => {
			executeModalShow.value = false
			if (executeCloseTimer) {
				clearTimeout(executeCloseTimer)
				executeCloseTimer = null
			}
			if (immediate) {
				executeTargetItem.value = null
				return
			}
			executeCloseTimer = setTimeout(() => {
				executeCloseTimer = null
				if (!executeModalShow.value) {
					executeTargetItem.value = null
				}
			}, 250)
		}

		const requestExecuteNow = async (
			item: IItem | IItems,
			clusterURLs?: string[]
		): Promise<IExecuteNowResult> => {
			try {
				const targetUrls = item.cluster_url ? [item.cluster_url] : clusterURLs
				const response = await itemsApi.executeNow(item.item_id, targetUrls)
				if (response?.success) {
					return {
						outcome: 'scheduled',
						statusCode: response.status_code ?? 202,
						title: 'Execution Scheduled',
						message:
							'The item has been scheduled for the next tick on its owning node (execution has not completed yet) without modifying its schedule.',
						nodeId: response.data?.node_id
					}
				}
				return {
					outcome: 'error',
					statusCode: response?.status_code,
					title: 'Execution Failed',
					message: 'The server returned an unexpected response.'
				}
			} catch (err: any) {
				return mapExecuteNowError(err)
			}
		}

		const executeItemNow = async (
			item: IItem | IItems,
			clusterURLs?: string[]
		): Promise<IExecuteNowResult> => {
			loading.execute = true
			try {
				return await requestExecuteNow(item, clusterURLs)
			} finally {
				loading.execute = false
			}
		}

		/**
		 * Core executes one item per request, so the items are sent a few at a time. A rejected
		 * session or permission would fail every item, so nothing more is sent after one.
		 * Items that were never sent have no entry in the result.
		 */
		const executeItemsNow = async <T extends IItem | IItems>(
			items: T[],
			clusterURLs?: string[],
			options: {
				shouldStop?: () => boolean
				onResult?: (item: T, result: IExecuteNowResult) => void
			} = {}
		): Promise<Array<{ item: T; result: IExecuteNowResult }>> => {
			const results: Array<{ item: T; result: IExecuteNowResult }> = []
			let next = 0
			let denied = false

			const worker = async () => {
				while (next < items.length && !denied && !options.shouldStop?.()) {
					const item = items[next++]!
					const result = await requestExecuteNow(item, clusterURLs)
					if (result.statusCode === 401 || result.statusCode === 403) denied = true
					results.push({ item, result })
					options.onResult?.(item, result)
				}
			}

			await Promise.all(Array.from({ length: BULK_EXECUTE_CONCURRENCY }, worker))
			return results
		}

		const itemIpStats = ref<IItemIpStats | null>(null)
		const itemIpStatsModalShow = ref<boolean>(false)
		const selectedItemId = ref<string | null>(null)
		const ipStatsClusterURLs = ref<string[] | undefined>()
		const ipStatsError = ref<string | null>(null)
		const defaultIpStatsFilter = (): IItemIpStatsParams => ({
			ip: '',
			sort: 'last_seen',
			order: 'desc',
			limit: 10,
			offset: 0
		})
		const filterIpStats = reactive<IItemIpStatsParams>(defaultIpStatsFilter())
		const ipStatsPagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		let ipStatsRequestId = 0

		const resetIpStats = () => {
			ipStatsRequestId++
			itemIpStats.value = null
			ipStatsError.value = null
			loading.ipStats = false
			Object.assign(filterIpStats, defaultIpStatsFilter())
			ipStatsPagination.rows = 10
			ipStatsPagination.currentPage = 1
			ipStatsPagination.totalRecords = 0
		}

		const fetchItemIpStats = async () => {
			const itemId = selectedItemId.value
			if (!itemId) return

			const requestId = ++ipStatsRequestId
			loading.ipStats = true
			ipStatsError.value = null

			try {
				const { ip, ...rest } = filterIpStats
				const response = await itemsApi.getItemIpStats(
					itemId,
					{ ...rest, ...(ip?.trim() ? { ip: ip.trim() } : {}) },
					ipStatsClusterURLs.value,
					{ rethrowErrors: true, suppressErrorToast: true }
				)
				if (requestId !== ipStatsRequestId) return

				if (!response?.success || !response.data) {
					throw new Error('The server returned an unexpected response.')
				}

				itemIpStats.value = { data: response.data }
				ipStatsPagination.totalRecords = response.data.total
				return response.data
			} catch (err: any) {
				if (requestId !== ipStatsRequestId) return
				itemIpStats.value = null
				ipStatsPagination.totalRecords = 0
				ipStatsError.value =
					err?.data?.error?.detail || err?.message || 'Failed to fetch IP stats'
			} finally {
				if (requestId === ipStatsRequestId) loading.ipStats = false
			}
		}

		const toggleItemIpStatsModal = (itemId: string | null = null, clusterURLs?: string[]) => {
			resetIpStats()
			if (!itemIpStatsModalShow.value && itemId) {
				selectedItemId.value = itemId
				ipStatsClusterURLs.value = clusterURLs
				itemIpStatsModalShow.value = true
			} else {
				itemIpStatsModalShow.value = false
				selectedItemId.value = null
				ipStatsClusterURLs.value = undefined
			}
		}

		return {
			pagination,
			filter,
			items,
			currentItem,
			loading,
			error,
			tableError,
			selection,
			itemIpStats,
			itemIpStatsModalShow,
			selectedItemId,
			ipStatsError,
			filterIpStats,
			ipStatsPagination,
			resetFilter,
			fetchItems,
			fetchAllMatchingItems,
			fetchNodes,
			fetchHosts,
			fetchTemplates,
			fetchFilterTemplates,
			fetchEndpoints,
			fetchListeners,
			fetchItemIpStats,
			createItemForHost,
			createItemForTemplate,
			fetchItemById,
			updateItemHost,
			updateItemApliedTemplate,
			updateItemTemplate,
			deleteItem,
			bulkUpdateItemStatus,
			bulkDeleteItems,
			itemsModalShow,
			itemsFormMode,
			toggleItemsModalForm,
			itemsTemplateModalShow,
			toggleItemsTemplateModalForm,
			toggleItemIpStatsModal,
			executeModalShow,
			executeTargetItem,
			openExecuteModal,
			closeExecuteModal,
			executeItemNow,
			executeItemsNow
		}
	},
	{ persist: false }
)
