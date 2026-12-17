// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import endpointsApi from '@/app/api/endpoints.api'

import hostsApi from '@/app/api/hosts.api'
import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import { hydrateMissingByList } from '@/app/helpers/selection-hydration.helper'
import type { TAdmStatus } from '@@/shared/types/api.type'
import { FormMode } from '@@/shared/types/app.type'
import {
	EndpointType,
	type IEndpoint,
	type IEndpointForm,
	type IEndpointListParams
} from '@@/shared/types/endpoint.type'
import type { IHostSelect } from '@@/shared/types/host.type'

export const useEndpointsStore = defineStore(
	'endpoints',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<IEndpointListParams>({
			name: undefined,
			adm_status: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined,
			types: undefined,
			host_ids: undefined
		})
		const endpoints = ref<IEndpoint[]>([])
		const currentEndpoint = ref<IEndpoint | null>()
		const loading = reactive({
			table: false,
			form: false,
			hosts: false
		})
		const error = ref<any>({})
		const selection = reactive<{ hosts: IHostSelect[]; types: any[] }>({
			hosts: [],
			types: Object.entries(EndpointType).map(([key, value]) => ({
				label: key,
				value: value
			}))
		})

		let tableRequestId = 0
		let hostsRequestId = 0
		let activeClusterURLs: string[] | undefined = undefined

		const resetFilter = () => {
			tableRequestId++
			hostsRequestId++
			activeClusterURLs = undefined
			filter.name = undefined
			filter.adm_status = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.types = undefined
			filter.host_ids = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			selection.hosts = []
			loading.table = false
			loading.hosts = false
		}

		const fetchEndpoints = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			activeClusterURLs = clusterURLs ? [...clusterURLs] : undefined
			loading.table = true
			error.value = null

			try {
				const response = await endpointsApi.getEndpoints(filter, clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					endpoints.value = response.data.endpoints
					pagination.totalRecords = response.data.total ?? 0
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				error.value = err.message || 'Failed to fetch endpoints'
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingEndpoints = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<IEndpoint[]> =>
			fetchAllMatchingEntities<IEndpoint>({
				batchSize,
				defaultError: 'Failed to fetch all matching endpoints',
				getId: (e) => e.endpoint_id,
				getClusterUrl: (e) => e.cluster_url,
				fetchPage: async (offset, limit) => {
					const response = await endpointsApi.getEndpoints(
						{ ...filter, limit, offset },
						clusterURLs,
						{ suppressErrorToast: true, rethrowErrors: true }
					)
					return {
						success: response?.success,
						items: response?.data?.endpoints ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const bulkUpdateEndpointStatus = async (
			targetEndpoints: IEndpoint[],
			admStatus: TAdmStatus,
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IEndpoint>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetEndpoints,
				idKey: 'endpoint_id',
				getId: (e) => e.endpoint_id,
				getClusterUrl: (e) => e.cluster_url,
				defaultError: 'Failed to update endpoint status',
				executeBatch: (batch) =>
					endpointsApi.bulkUpdateEndpointStatus(
						{
							items: batch.map((endpoint) => ({
								endpoint_id: endpoint.endpoint_id,
								host_id: endpoint.host_id,
								name: endpoint.name,
								config: endpoint.config,
								adm_status: admStatus,
								...(endpoint.cluster_url
									? { cluster_url: endpoint.cluster_url }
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
					(e) => e.endpoint_id,
					(e) => e.cluster_url
				)
				endpoints.value = endpoints.value.map((e) =>
					matches(e) ? { ...e, adm_status: admStatus } : e
				)
			}

			return { succeeded, failed }
		}

		const bulkDeleteEndpoints = async (
			targetEndpoints: IEndpoint[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IEndpoint>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetEndpoints,
				idKey: 'endpoint_id',
				getId: (e) => e.endpoint_id,
				getClusterUrl: (e) => e.cluster_url,
				defaultError: 'Failed to delete endpoint',
				executeBatch: (batch) =>
					endpointsApi.bulkDeleteEndpoints(
						{
							items: batch.map((endpoint) => ({
								endpoint_id: endpoint.endpoint_id,
								...(endpoint.cluster_url
									? { cluster_url: endpoint.cluster_url }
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
					(e) => e.endpoint_id,
					(e) => e.cluster_url
				)
				endpoints.value = endpoints.value.filter((e) => !matches(e))
			}

			return { succeeded, failed }
		}

		const fetchHosts = async (
			clusterURLs?: string[],
			search?: string,
			selectedIds?: string[]
		) => {
			const requestId = ++hostsRequestId
			loading.hosts = true

			try {
				const trimmed = search?.trim()
				const query = { limit: 100, ...(trimmed ? { name: trimmed } : {}) }
				const response = await hostsApi.getHosts(query, clusterURLs)
				if (requestId !== hostsRequestId) return
				if (response?.success) {
					const hydrated = await hydrateMissingByList({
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
						isStale: () => requestId !== hostsRequestId
					})
					if (requestId !== hostsRequestId) return

					selection.hosts = hydrated.map((host) => ({
						...host,
						value: host.host_id,
						label: host.name
					}))
				}
			} catch (err: any) {
				if (requestId !== hostsRequestId) return
				console.error('Failed to fetch hosts:', err)
			} finally {
				if (requestId === hostsRequestId) {
					loading.hosts = false
				}
			}
		}

		const createEndpoint = async (payload: IEndpointForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await endpointsApi.createEndpoint(payload, clusterURLs)
				if (response && response.success) {
					await fetchEndpoints(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create endpoint'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateEndpoint = async (
			endpointId: string,
			payload: IEndpointForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await endpointsApi.updateEndpoint(endpointId, payload, clusterURLs)
				if (response && response.success) {
					await fetchEndpoints(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update endpoint'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteEndpoint = async (endpointId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await endpointsApi.deleteEndpoint(endpointId, clusterURLs)
				if (response && response.success) {
					endpoints.value = endpoints.value.filter((e) => e.endpoint_id !== endpointId)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete endpoint'
				throw err
			} finally {
				loading.form = false
			}
		}

		const endpointModalShow = ref<boolean>(false)
		const endpointFormMode = ref<FormMode>(FormMode.ADD)
		const toggleEndpointModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			endpoint: IEndpoint | null = null
		) => {
			endpointModalShow.value = value
			endpointFormMode.value = formMode
			currentEndpoint.value = endpoint
		}

		const setDetailCanvas = async (payload) => {
			endpointFormMode.value = FormMode.UPDATE

			try {
				const response = await endpointsApi.getEndpoints({ name: payload.name })

				if (response?.success) {
					const { endpoints } = response.data
					const data = endpoints.find((h) => h.endpoint_id == payload.endpoint_id) ?? null
					currentEndpoint.value = data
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
			endpoints,
			currentEndpoint,
			loading,
			error,
			selection,
			resetFilter,
			fetchEndpoints,
			fetchAllMatchingEndpoints,
			fetchHosts,
			createEndpoint,
			updateEndpoint,
			deleteEndpoint,
			bulkUpdateEndpointStatus,
			bulkDeleteEndpoints,
			endpointModalShow,
			endpointFormMode,
			toggleEndpointModalForm,
			setDetailCanvas
		}
	},
	{ persist: false }
)
