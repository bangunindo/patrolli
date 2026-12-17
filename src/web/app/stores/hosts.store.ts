// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'
import type { AxiosRequestConfig } from 'axios'

import { defineStore } from 'pinia'

import hostsApi from '@/app/api/hosts.api'

import nodesApi from '@/app/api/nodes.api'
import templatesApi from '@/app/api/templates.api'
import { extractApiErrorMessage } from '@/app/helpers/api-error.helper'
import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import { hydrateMissingById } from '@/app/helpers/selection-hydration.helper'
import { FormMode } from '@@/shared/types/app.type'
import type { TAdmStatus } from '@@/shared/types/api.type'
import type { IClusterNodeSelect } from '@@/shared/types/cluster.type'
import type {
	IHost,
	IHostForm,
	IHostFormTemplate,
	IHostListParams
} from '@@/shared/types/host.type'
import type {
	ITemplateApplyForm,
	ITemplateSelect,
	ITemplateUnapplyForm
} from '@@/shared/types/template.type'

const buildTemplateRequestConfig = (options?: {
	suppressToasts?: boolean
	timeout?: number
}): AxiosRequestConfig | undefined => {
	const config: AxiosRequestConfig = {
		...(options?.suppressToasts
			? { suppressSuccessToast: true, suppressErrorToast: true }
			: {}),
		...(options?.timeout !== undefined ? { timeout: options.timeout } : {})
	}
	return Object.keys(config).length > 0 ? config : undefined
}

export const useHostsStore = defineStore(
	'hosts',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<IHostListParams>({
			name: undefined,
			monitored_by: undefined,
			adm_status: undefined,
			labels: undefined,
			template_ids: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined
		})

		const hosts = ref<IHost[]>([])
		const currentHost = ref<IHost | null>(null)
		const loading = reactive({
			table: false,
			form: false,
			nodes: false,
			formNodes: false,
			templates: false,
			filterTemplates: false
		})
		const error = ref<string | null>(null)
		const formNodesError = ref<string | null>(null)
		const selection = reactive<{
			templates: ITemplateSelect[]
			filterTemplates: ITemplateSelect[]
			nodes: IClusterNodeSelect[]
			formNodes: IClusterNodeSelect[]
		}>({
			templates: [],
			filterTemplates: [],
			nodes: [],
			formNodes: []
		})

		let tableRequestId = 0
		let templatesRequestId = 0
		let formTemplatesRequestId = 0
		let nodesRequestId = 0
		let formNodesRequestId = 0
		let filterTemplatesRequestId = 0
		let linkTemplatesInFlight = 0

		const resetFilter = () => {
			tableRequestId++
			templatesRequestId++
			formTemplatesRequestId++
			nodesRequestId++
			formNodesRequestId++
			filterTemplatesRequestId++
			linkTemplatesInFlight = 0
			filter.name = undefined
			filter.monitored_by = undefined
			filter.adm_status = undefined
			filter.labels = undefined
			filter.template_ids = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			selection.templates = []
			selection.nodes = []
			selection.formNodes = []
			selection.filterTemplates = []
			formNodesError.value = null
			loading.form = false
			loading.table = false
			loading.nodes = false
			loading.formNodes = false
			loading.templates = false
			loading.filterTemplates = false
		}

		const fetchHosts = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			loading.table = true
			error.value = null
			try {
				const response = clusterURLs
					? await hostsApi.getHosts(filter, clusterURLs)
					: await hostsApi.getHosts(filter)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					hosts.value = response.data.hosts
					pagination.totalRecords = response.data.total ?? 0
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				error.value = err.message || 'Failed to fetch hosts'
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingHosts = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<IHost[]> =>
			fetchAllMatchingEntities<IHost>({
				batchSize,
				defaultError: 'Failed to fetch all matching hosts',
				getId: (h) => h.host_id,
				getClusterUrl: (h) => h.cluster_url,
				fetchPage: async (offset, limit) => {
					const query: IHostListParams = {
						...filter,
						limit,
						offset
					}
					const requestConfig = {
						suppressErrorToast: true,
						rethrowErrors: true
					}
					const response = clusterURLs
						? await hostsApi.getHosts(query, clusterURLs, requestConfig)
						: await hostsApi.getHosts(query, undefined, requestConfig)
					return {
						success: response?.success,
						items: response?.data?.hosts ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const fetchTemplates = async (clusterURLs?: string[], search?: string) => {
			const requestId = ++templatesRequestId
			const isSearch = search !== undefined
			const formRequestId = isSearch ? null : ++formTemplatesRequestId
			loading.templates = true
			if (!isSearch) {
				loading.form = true
				selection.templates = []
			}
			error.value = null
			try {
				const trimmed = search?.trim()
				const query = { limit: 100, ...(trimmed ? { name: trimmed } : {}) }
				const response = await templatesApi.getTemplates(query, clusterURLs)
				if (requestId !== templatesRequestId) return
				if (response?.success) {
					selection.templates = response.data.templates.map((template) => ({
						...template,
						value: template.template_id,
						label: template.name
					}))
				}
			} catch (err: any) {
				if (requestId !== templatesRequestId) return
				error.value = err.message || 'Failed to fetch templates'
			} finally {
				const isLatestRequest = requestId === templatesRequestId
				if (isLatestRequest) {
					loading.templates = false
				}
				if (
					linkTemplatesInFlight === 0 &&
					(isLatestRequest ||
						(formRequestId !== null && formRequestId === formTemplatesRequestId))
				) {
					loading.form = false
				}
			}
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

		const fetchFormNodes = async (clusterURLs?: string[]) => {
			const requestId = ++formNodesRequestId
			loading.formNodes = true
			selection.formNodes = []
			formNodesError.value = null
			try {
				const response = await nodesApi.getNodes(clusterURLs)
				if (requestId !== formNodesRequestId) return
				if (response?.success) {
					selection.formNodes = response.data.nodes.map((node) => ({
						...node,
						value: node.node_id,
						label: node.name
					}))
				} else {
					selection.formNodes = []
					formNodesError.value =
						response?.error?.detail ||
						response?.error?.title ||
						'Failed to load cluster nodes'
				}
			} catch (err: any) {
				if (requestId !== formNodesRequestId) return
				selection.formNodes = []
				formNodesError.value = err?.message || 'Failed to load cluster nodes'
				console.error('Failed to fetch form nodes:', err)
			} finally {
				if (requestId === formNodesRequestId) {
					loading.formNodes = false
				}
			}
		}

		const createHost = async (
			payload: IHostForm,
			template: IHostFormTemplate,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await hostsApi.createHost(payload, clusterURLs)
				if (response && response?.success) {
					if (
						template.template_id &&
						template.template_id.length > 0 &&
						response.data?.host_id
					) {
						const hostId = response.data.host_id
						await linkHostsToTemplates([hostId], template, clusterURLs)
					}

					await fetchHosts() // Refresh the list
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create host'
				throw err
			} finally {
				loading.form = false
			}
		}

		const unlinkHostTemplatePairs = async (
			unapplyList: ITemplateUnapplyForm['unapply_list'],
			clusterURLs?: string[],
			options?: { suppressToasts?: boolean; timeout?: number }
		) => {
			try {
				const body: ITemplateUnapplyForm = {
					unapply_list: unapplyList
				}
				const requestConfig = buildTemplateRequestConfig(options)
				const response = requestConfig
					? await templatesApi.unapplyTemplate(body, clusterURLs, requestConfig)
					: await templatesApi.unapplyTemplate(body, clusterURLs)

				if (response && response.success === false) {
					throw new Error(extractApiErrorMessage(response, 'Failed to unapply template'))
				}

				return response
			} catch (err: any) {
				error.value = extractApiErrorMessage(err, 'Failed to unapply template')
				throw err
			}
		}

		const unlinkHostsFromTemplates = async (
			hostIds: string[],
			templateChoices: { template_id: string; keep_items: boolean }[],
			clusterURLs?: string[]
		) => {
			const unapplyList: ITemplateUnapplyForm['unapply_list'] = []
			hostIds.forEach((hostid) => {
				templateChoices.forEach((choice) => {
					unapplyList.push({
						host_id: hostid,
						keep_items: choice.keep_items,
						template_id: choice.template_id
					})
				})
			})

			return unlinkHostTemplatePairs(unapplyList, clusterURLs)
		}

		const updateHost = async (
			id: string,
			payload: IHostForm,
			template: IHostFormTemplate,
			unapplyChoices: { template_id: string; keep_items: boolean }[] = [],
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await hostsApi.updateHost(id, payload, clusterURLs)
				if (response && response.success) {
					const existingTemplateIds =
						currentHost.value?.templates?.map((t) => t.template_id) || []
					const newTemplateIds = template.template_id || []

					const toApply = newTemplateIds.filter(
						(tid) => !existingTemplateIds.includes(tid)
					)

					if (toApply.length > 0) {
						await linkHostsToTemplates([id], { template_id: toApply }, clusterURLs)
					}

					if (unapplyChoices.length > 0) {
						await unlinkHostsFromTemplates([id], unapplyChoices, clusterURLs)
					}

					await fetchHosts() // Refresh the list
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update host'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteHost = async (hostId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await hostsApi.deleteHost(hostId, clusterURLs)
				if (response && response.success) {
					hosts.value = hosts.value.filter((h) => h.host_id !== hostId)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete host'
				throw err
			} finally {
				loading.form = false
			}
		}

		const bulkUpdateHostStatus = async (
			targetHosts: IHost[],
			admStatus: TAdmStatus,
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IHost>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetHosts,
				idKey: 'host_id',
				getId: (h) => h.host_id,
				getClusterUrl: (h) => h.cluster_url,
				defaultError: 'Failed to update host status',
				executeBatch: (batch) =>
					hostsApi.bulkUpdateHosts(
						{
							items: batch.map((host) => ({
								host_id: host.host_id,
								name: host.name,
								adm_status: admStatus,
								labels: host.labels ?? {},
								...(host.cluster_url ? { cluster_url: host.cluster_url } : {})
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
					(h) => h.host_id,
					(h) => h.cluster_url
				)
				hosts.value = hosts.value.map((h) =>
					matches(h) ? { ...h, adm_status: admStatus } : h
				)
			}

			return { succeeded, failed }
		}

		const bulkDeleteHosts = async (
			targetHosts: IHost[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IHost>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetHosts,
				idKey: 'host_id',
				getId: (h) => h.host_id,
				getClusterUrl: (h) => h.cluster_url,
				defaultError: 'Failed to delete host',
				executeBatch: (batch) =>
					hostsApi.bulkDeleteHosts(
						{
							items: batch.map((host) => ({
								host_id: host.host_id,
								...(host.cluster_url ? { cluster_url: host.cluster_url } : {})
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
					(h) => h.host_id,
					(h) => h.cluster_url
				)
				hosts.value = hosts.value.filter((h) => !matches(h))
			}

			return { succeeded, failed }
		}

		const linkHostsToTemplates = async (
			hostIds: string[],
			payload: IHostFormTemplate,
			clusterURLs?: string[],
			options?: { skipRefresh?: boolean; suppressToasts?: boolean; timeout?: number }
		) => {
			linkTemplatesInFlight++
			loading.form = true
			error.value = null
			try {
				const body: ITemplateApplyForm = {
					host_ids: hostIds,
					template_ids: payload.template_id ?? []
				}
				const requestConfig = buildTemplateRequestConfig(options)
				const responses = requestConfig
					? await templatesApi.applyTemplate(body, clusterURLs, requestConfig)
					: await templatesApi.applyTemplate(body, clusterURLs)

				if (responses && responses.success === false) {
					throw new Error(extractApiErrorMessage(responses, 'Failed to link templates'))
				}

				if (responses) {
					if (!options?.skipRefresh) {
						await fetchHosts()
					}
					return responses
				}
			} catch (err: any) {
				error.value = extractApiErrorMessage(err, 'Failed to link templates')
				throw err
			} finally {
				linkTemplatesInFlight = Math.max(0, linkTemplatesInFlight - 1)
				if (linkTemplatesInFlight === 0) {
					loading.form = false
				}
			}
		}

		const hostModalShow = ref<boolean>(false)
		const hostFormMode = ref<FormMode>(FormMode.ADD)
		const toggleHostModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			host: IHost | null = null
		) => {
			hostModalShow.value = value
			hostFormMode.value = formMode
			currentHost.value = host
		}

		const setDetailCanvas = async (payload) => {
			hostFormMode.value = FormMode.UPDATE

			try {
				const response = await hostsApi.getHosts({ name: payload.name })

				if (response?.success) {
					const { hosts } = response.data
					const host = hosts.find((h) => h.host_id == payload.host_id) ?? null
					currentHost.value = host
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch hosts'
			} finally {
				loading.table = false
			}
		}

		return {
			filter,
			pagination,
			hosts,
			currentHost,
			loading,
			error,
			formNodesError,
			resetFilter,
			fetchHosts,
			fetchAllMatchingHosts,
			createHost,
			updateHost,
			deleteHost,
			bulkUpdateHostStatus,
			bulkDeleteHosts,
			linkHostsToTemplates,
			unlinkHostsFromTemplates,
			unlinkHostTemplatePairs,
			hostModalShow,
			hostFormMode,
			toggleHostModalForm,
			selection,
			fetchTemplates,
			fetchFilterTemplates,
			fetchNodes,
			fetchFormNodes,
			setDetailCanvas
		}
	},
	{ persist: false }
)
