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
import { fetchAllPages } from '@/app/helpers/pagination.helper'
import { safeClone } from '@/app/services/forms/path-helper'

import { FormMode } from '@@/shared/types/app.type'
import type { IBaseResponse } from '@@/shared/types/api.type'
import type { IItemForm, IItems } from '@@/shared/types/item.type'
import type {
	ITemplate,
	ITemplateForm,
	ITemplateLinkToPayload,
	ITemplateListParams
} from '@@/shared/types/template.type'

export interface CloneTemplateItemFailure {
	itemId: string
	name?: string
	reason: string
}

function getResponseErrorReason(res: IBaseResponse | undefined, fallback: string): string {
	return res?.error?.detail || res?.error?.title || fallback
}

export const useTemplatesStore = defineStore(
	'templates',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<ITemplateListParams>({
			name: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined
		})
		const templates = ref<ITemplate[]>([])
		const currentTemplate = ref<ITemplate | null>(null)
		const loading = reactive({
			table: false,
			form: false
		})
		const error = ref<string | null>(null)
		const tableError = ref<string | null>(null)

		let tableRequestId = 0

		const resetFilter = () => {
			tableRequestId++
			filter.name = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			pagination.totalRecords = 0
			templates.value = []
			tableError.value = null
			loading.table = false
		}

		const fetchTemplates = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			loading.table = true
			error.value = null
			tableError.value = null

			try {
				const response = await templatesApi.getTemplates(filter, clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					templates.value = response.data.templates
					pagination.totalRecords = response.data.total ?? 0
				} else {
					tableError.value = 'Failed to fetch templates'
					error.value = tableError.value
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				tableError.value = err.message || 'Failed to fetch templates'
				error.value = tableError.value
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingTemplates = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<ITemplate[]> =>
			fetchAllMatchingEntities<ITemplate>({
				batchSize,
				defaultError: 'Failed to fetch all matching templates',
				getId: (t) => t.template_id,
				getClusterUrl: (t) => t.cluster_url,
				fetchPage: async (offset, limit) => {
					const response = await templatesApi.getTemplates(
						{ ...filter, limit, offset },
						clusterURLs,
						{ suppressErrorToast: true, rethrowErrors: true }
					)
					return {
						success: response?.success,
						items: response?.data?.templates ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const bulkDeleteTemplates = async (
			targetTemplates: ITemplate[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<ITemplate>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetTemplates,
				idKey: 'template_id',
				getId: (t) => t.template_id,
				getClusterUrl: (t) => t.cluster_url,
				defaultError: 'Failed to delete template',
				executeBatch: (batch) =>
					templatesApi.bulkDeleteTemplates(
						{
							items: batch.map((template) => ({
								template_id: template.template_id,
								...(template.cluster_url
									? { cluster_url: template.cluster_url }
									: {})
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
					(t) => t.template_id,
					(t) => t.cluster_url
				)
				templates.value = templates.value.filter((t) => !matches(t))
			}

			return { succeeded, failed }
		}

		const createTemplate = async (payload: ITemplateForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await templatesApi.createTemplate(payload, clusterURLs)
				if (response && response.success) {
					await fetchTemplates()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create template'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateTemplateLink = async (
			templateId: string,
			payload: ITemplateLinkToPayload,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await templatesApi.linkTemplate(templateId, payload, clusterURLs)
				if (response && response.success) {
					await fetchTemplates()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update templates'
				throw err
			} finally {
				loading.form = false
			}
		}

		const linkTemplatesFor = async (
			templateId: string,
			linkToIds: string[],
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const promises = linkToIds.map((linkId) =>
					templatesApi.linkTemplate(
						templateId,
						{ link_to_template_id: linkId },
						clusterURLs
					)
				)
				await Promise.all(promises)
			} catch (err: any) {
				error.value = err.message || 'Failed to link templates'
				throw err
			} finally {
				loading.form = false
			}
		}

		const unlinkTemplatesFor = async (
			templateId: string,
			unlinkChoices: { unlink_from_template_id: string; keep_items: boolean }[],
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const promises = unlinkChoices.map((choice) =>
					templatesApi.unlinkTemplate(templateId, choice, clusterURLs)
				)
				await Promise.all(promises)
			} catch (err: any) {
				error.value = err.message || 'Failed to unlink templates'
				throw err
			} finally {
				loading.form = false
			}
		}

		const fetchTemplatesDetail = async (templateId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await templatesApi.getTemplateById(templateId, clusterURLs)
				if (response?.success) {
					return response.data
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch templates'
			} finally {
				loading.form = false
			}
		}

		const updateTemplate = async (
			templateId: string,
			payload: ITemplateForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await templatesApi.updateTemplate(templateId, payload, clusterURLs)
				if (response && response.success) {
					await fetchTemplates()
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update template'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteTemplate = async (templateId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await templatesApi.deleteTemplate(templateId, clusterURLs)
				if (response && response.success) {
					templates.value = templates.value.filter((t) => t.template_id !== templateId)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete template'
				throw err
			} finally {
				loading.form = false
			}
		}

		const cloneTemplateItems = async (
			sourceTemplateId: string,
			targetTemplateId: string,
			sourceClusterURLs?: string[],
			targetClusterURLs?: string[]
		): Promise<{
			total: number
			succeeded: number
			failed: number
			fetchFailed: boolean
			failures: CloneTemplateItemFailure[]
		}> => {
			loading.form = true
			try {
				let allItems: IItems[] = []
				let fetchFailed = false

				try {
					allItems = await fetchAllPages<IItems>(
						async (limit, offset) => {
							const res = await itemsApi.getItems(
								{
									template_ids: [sourceTemplateId],
									exclusivity: ['template'],
									limit,
									offset
								},
								sourceClusterURLs
							)
							if (!res?.success) {
								throw new Error(
									getResponseErrorReason(res, 'Unsuccessful response')
								)
							}
							return {
								items: res.data?.items ?? [],
								total: res.data?.total
							}
						},
						{ pageSize: 1000 }
					)
				} catch (err) {
					console.error(
						'[templates.store] Failed to fetch source template items for cloning:',
						{ sourceTemplateId, targetTemplateId, error: err }
					)
					fetchFailed = true
				}

				// Exclude inherited items because linked templates already provide them
				const directItems = allItems.filter((item) => !item.template_item_id)
				if (directItems.length === 0) {
					return { total: 0, succeeded: 0, failed: 0, fetchFailed, failures: [] }
				}

				const BATCH_SIZE = 5
				let succeeded = 0
				let failed = 0
				const failures: CloneTemplateItemFailure[] = []

				for (let i = 0; i < directItems.length; i += BATCH_SIZE) {
					const batch = directItems.slice(i, i + BATCH_SIZE)
					const results = await Promise.allSettled(
						batch.map(async (listItem) => {
							const detailRes = await itemsApi.getItemById(
								listItem.item_id,
								sourceClusterURLs
							)
							const item = detailRes?.success ? detailRes.data : undefined
							if (!item) {
								throw new Error(
									getResponseErrorReason(
										detailRes,
										`Failed to fetch detail for item ${listItem.item_id}`
									)
								)
							}

							const rawConfig = (item.config ?? item.resolved_config) as
								| Record<string, any>
								| undefined
							const itemType = item.type ?? rawConfig?.type
							const innerConfig =
								rawConfig &&
								typeof rawConfig === 'object' &&
								'config' in rawConfig &&
								rawConfig.config &&
								typeof rawConfig.config === 'object'
									? rawConfig.config
									: rawConfig

							let parsedLabels: Record<string, any> = {}
							if (typeof item.labels === 'string') {
								try {
									parsedLabels = JSON.parse(item.labels || '{}')
								} catch {
									parsedLabels = {}
								}
							} else if (item.labels && typeof item.labels === 'object') {
								parsedLabels = safeClone(item.labels) as Record<string, any>
							}

							const itemName = item.name || item.resolved_name || ''
							const payload: Record<string, any> = {
								name: itemName,
								schedule: item.schedule || item.resolved_schedule || '30s',
								timeout_ms: Number(
									item.timeout_ms ?? item.resolved_timeout_ms ?? 1000
								),
								adm_status: Number(
									item.adm_status ?? item.resolved_adm_status ?? 1
								),
								flags: Number(item.flags ?? 0),
								labels: parsedLabels,
								config: {
									type: itemType,
									config: safeClone(innerConfig ?? {})
								}
							}
							if (item.retry !== undefined && item.retry !== null) {
								payload.retry = safeClone(item.retry)
							}
							const createRes = await itemsApi.createItemForTemplate(
								targetTemplateId,
								payload as IItemForm,
								targetClusterURLs
							)
							return { createRes, itemName }
						})
					)

					for (let j = 0; j < results.length; j++) {
						const result = results[j]!
						const listItem = batch[j]!
						const fallbackName = listItem.name || listItem.resolved_name || undefined

						if (result.status === 'fulfilled' && result.value.createRes?.success) {
							succeeded++
						} else {
							failed++
							const name =
								result.status === 'fulfilled'
									? result.value.itemName || fallbackName
									: fallbackName
							const reason =
								result.status === 'rejected'
									? result.reason instanceof Error
										? result.reason.message
										: String(result.reason ?? 'Unknown error')
									: getResponseErrorReason(
											result.value.createRes,
											'Failed to create cloned template item'
										)

							console.error('[templates.store] Failed to clone template item:', {
								sourceTemplateId,
								targetTemplateId,
								itemId: listItem.item_id,
								name,
								reason
							})
							failures.push({
								itemId: listItem.item_id,
								name,
								reason
							})
						}
					}
				}

				return { total: directItems.length, succeeded, failed, fetchFailed, failures }
			} finally {
				loading.form = false
			}
		}

		const templateModalShow = ref<boolean>(false)
		const templateFormMode = ref<FormMode>(FormMode.ADD)
		const toggleTemplateModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			template: ITemplate | null = null
		) => {
			templateModalShow.value = value
			templateFormMode.value = formMode
			currentTemplate.value = template
		}

		return {
			filter,
			pagination,
			templates,
			currentTemplate,
			loading,
			error,
			tableError,
			resetFilter,
			fetchTemplates,
			fetchAllMatchingTemplates,
			createTemplate,
			updateTemplateLink,
			linkTemplatesFor,
			unlinkTemplatesFor,
			cloneTemplateItems,
			fetchTemplatesDetail,
			updateTemplate,
			deleteTemplate,
			bulkDeleteTemplates,
			templateModalShow,
			templateFormMode,
			toggleTemplateModalForm
		}
	},
	{ persist: false }
)
