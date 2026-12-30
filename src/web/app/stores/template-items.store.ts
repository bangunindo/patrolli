// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import itemsApi from '@/app/api/items.api'
import templatesApi from '@/app/api/templates.api'

import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import type { TAdmStatus } from '@@/shared/types/api.type'
import { FormMode } from '@@/shared/types/app.type'
import { ItemType, type IItem, type IItemListParams, type IItems } from '@@/shared/types/item.type'
import type { ITemplate } from '@@/shared/types/template.type'

export const useTemplateItemsStore = defineStore(
	'template-items',
	() => {
		const templateId = ref<string>('')
		const currentTemplate = ref<ITemplate | null>(null)

		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<IItemListParams>({
			name: undefined,
			adm_status: undefined,
			labels: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined,
			types: undefined,
			template_ids: undefined,
			exclusivity: ['template']
		})

		const items = ref<IItems[]>([])
		const currentItem = ref<IItem | null>(null)
		const loading = reactive({
			table: false,
			form: false,
			template: false
		})
		const error = ref<string | null>(null)
		const tableError = ref<string | null>(null)
		const selection = reactive<{
			types?: any[]
		}>({
			types: Object.entries(ItemType).map(([key, value]) => ({
				label: key,
				value: value
			}))
		})

		const setTemplateId = (id: string) => {
			templateId.value = id
			filter.template_ids = [id]
		}

		let templateRequestId = 0

		const fetchTemplate = async (clusterURLs?: string[]) => {
			const requestId = ++templateRequestId
			loading.template = true
			error.value = null
			try {
				const response = await templatesApi.getTemplateById(templateId.value, clusterURLs)
				if (requestId !== templateRequestId) return
				if (response?.success) {
					currentTemplate.value = response.data ?? null
					return response.data
				}
			} catch (err: any) {
				if (requestId !== templateRequestId) return
				error.value = err.message || 'Failed to fetch template'
			} finally {
				if (requestId === templateRequestId) {
					loading.template = false
				}
			}
		}

		let tableRequestId = 0

		const fetchItems = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			loading.table = true
			error.value = null
			tableError.value = null

			try {
				const response = await itemsApi.getItems(filter, clusterURLs)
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
				defaultError: 'Failed to fetch all matching template items',
				getId: (i) => i.item_id,
				getClusterUrl: (i) => i.cluster_url,
				fetchPage: async (offset, limit) => {
					const response = await itemsApi.getItems(
						{ ...filter, limit, offset },
						clusterURLs,
						{ suppressErrorToast: true, rethrowErrors: true }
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
				defaultError: 'Failed to update template item status',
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
				defaultError: 'Failed to delete template item',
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

		const deleteItem = async (itemId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await itemsApi.deleteItem(itemId, clusterURLs)
				if (response && response.success) {
					items.value = items.value.filter((i) => i.item_id !== itemId)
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

		const resetStore = () => {
			tableRequestId++
			templateRequestId++
			templateId.value = ''
			currentTemplate.value = null
			items.value = []
			currentItem.value = null
			pagination.rows = 10
			pagination.currentPage = 1
			pagination.totalRecords = 0
			filter.name = undefined
			filter.adm_status = undefined
			filter.labels = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.types = undefined
			filter.template_ids = undefined
			filter.limit = 10
			filter.offset = 0
			tableError.value = null
			loading.table = false
			loading.template = false
			error.value = null
		}

		return {
			templateId,
			currentTemplate,
			pagination,
			filter,
			items,
			currentItem,
			loading,
			error,
			tableError,
			selection,
			setTemplateId,
			fetchTemplate,
			fetchItems,
			fetchAllMatchingItems,
			fetchItemById,
			deleteItem,
			bulkUpdateItemStatus,
			bulkDeleteItems,
			itemsModalShow,
			itemsFormMode,
			toggleItemsModalForm,
			resetStore
		}
	},
	{ persist: false }
)
