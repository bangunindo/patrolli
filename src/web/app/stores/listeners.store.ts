// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import listenersApi from '@/app/api/listeners.api'

import hostsApi from '@/app/api/hosts.api'
import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import type { TAdmStatus } from '@@/shared/types/api.type'
import { FormMode } from '@@/shared/types/app.type'
import type { IHostSelect } from '@@/shared/types/host.type'
import {
	ListenerType,
	type IListener,
	type IListenerForm,
	type IListenerListParams
} from '@@/shared/types/listener.type'

export const useListenerStore = defineStore(
	'listeners',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<IListenerListParams>({
			name: undefined,
			adm_status: undefined,
			labels: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined,
			types: undefined
		})
		const listeners = ref<IListener[]>([])
		const currentListener = ref<IListener | null>()
		const loading = reactive({
			table: false,
			form: false
		})
		const error = ref<any>({})
		const selection = reactive<{ hosts: IHostSelect[]; types: any[] }>({
			hosts: [],
			types: Object.entries(ListenerType).map(([key, value]) => ({
				label: key,
				value: value
			}))
		})

		let tableRequestId = 0
		let activeClusterURLs: string[] | undefined = undefined

		const resetFilter = () => {
			tableRequestId++
			activeClusterURLs = undefined
			filter.name = undefined
			filter.adm_status = undefined
			filter.labels = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.types = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			loading.table = false
		}

		const fetchListeners = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			activeClusterURLs = clusterURLs ? [...clusterURLs] : undefined
			loading.table = true
			error.value = null

			try {
				const response = await listenersApi.getListeners(filter, clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					listeners.value = response.data.listeners
					pagination.totalRecords = response.data.total ?? 0
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				error.value = err.message || 'Failed to fetch listeners'
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingListeners = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<IListener[]> =>
			fetchAllMatchingEntities<IListener>({
				batchSize,
				defaultError: 'Failed to fetch all matching listeners',
				getId: (l) => l.listener_id,
				getClusterUrl: (l) => l.cluster_url,
				fetchPage: async (offset, limit) => {
					const response = await listenersApi.getListeners(
						{ ...filter, limit, offset },
						clusterURLs,
						{ suppressErrorToast: true, rethrowErrors: true }
					)
					return {
						success: response?.success,
						items: response?.data?.listeners ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const bulkUpdateListenerStatus = async (
			targetListeners: IListener[],
			admStatus: TAdmStatus,
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IListener>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetListeners,
				idKey: 'listener_id',
				getId: (l) => l.listener_id,
				getClusterUrl: (l) => l.cluster_url,
				defaultError: 'Failed to update listener status',
				executeBatch: (batch) =>
					listenersApi.bulkUpdateListenerStatus(
						{
							items: batch.map((listener) => ({
								listener_id: listener.listener_id,
								name: listener.name,
								config: listener.config,
								labels: listener.labels ?? {},
								adm_status: admStatus,
								...(listener.batch !== undefined ? { batch: listener.batch } : {}),
								...(listener.worker_count !== undefined
									? { worker_count: listener.worker_count }
									: {}),
								...(listener.disable_cluster_forwarding !== undefined
									? {
											disable_cluster_forwarding:
												listener.disable_cluster_forwarding
										}
									: {}),
								...(listener.cluster_url
									? { cluster_url: listener.cluster_url }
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
					(l) => l.listener_id,
					(l) => l.cluster_url
				)
				listeners.value = listeners.value.map((l) =>
					matches(l) ? { ...l, adm_status: admStatus } : l
				)
			}

			return { succeeded, failed }
		}

		const bulkDeleteListeners = async (
			targetListeners: IListener[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<IListener>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetListeners,
				idKey: 'listener_id',
				getId: (l) => l.listener_id,
				getClusterUrl: (l) => l.cluster_url,
				defaultError: 'Failed to delete listener',
				executeBatch: (batch) =>
					listenersApi.bulkDeleteListeners(
						{
							items: batch.map((listener) => ({
								listener_id: listener.listener_id,
								...(listener.cluster_url
									? { cluster_url: listener.cluster_url }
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
					(l) => l.listener_id,
					(l) => l.cluster_url
				)
				listeners.value = listeners.value.filter((l) => !matches(l))
			}

			return { succeeded, failed }
		}

		const fetchHosts = async (clusterURLs?: string[]) => {
			loading.form = true
			error.value = null

			try {
				const response = await hostsApi.getHosts({ limit: 100 }, clusterURLs)
				if (response?.success) {
					selection.hosts = response.data.hosts.map((host) => ({
						...host,
						value: host.host_id,
						label: host.name
					}))
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch templates'
			} finally {
				loading.form = false
			}
		}

		const createListener = async (payload: IListenerForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await listenersApi.createListener(payload, clusterURLs)
				if (response && response.success) {
					await fetchListeners(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create listener'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateListener = async (
			listenerId: string,
			payload: IListenerForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await listenersApi.updateListener(listenerId, payload, clusterURLs)
				if (response && response.success) {
					await fetchListeners(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update listener'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteListener = async (listenerId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await listenersApi.deleteListener(listenerId, clusterURLs)
				if (response && response.success) {
					listeners.value = listeners.value.filter((l) => l.listener_id !== listenerId)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete listener'
				throw err
			} finally {
				loading.form = false
			}
		}

		const listenerModalShow = ref<boolean>(false)
		const listenerFormMode = ref<FormMode>(FormMode.ADD)
		const toggleListenerModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			listener: IListener | null = null
		) => {
			listenerModalShow.value = value
			listenerFormMode.value = formMode
			currentListener.value = listener
		}

		const setDetailCanvas = async (payload) => {
			listenerFormMode.value = FormMode.UPDATE

			try {
				const response = await listenersApi.getListeners({ name: payload.name })

				if (response?.success) {
					const { listeners } = response.data
					const data = listeners.find((h) => h.listener_id == payload.listener_id) ?? null
					currentListener.value = data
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
			listeners,
			currentListener,
			loading,
			error,
			selection,
			resetFilter,
			fetchListeners,
			fetchAllMatchingListeners,
			fetchHosts,
			createListener,
			updateListener,
			deleteListener,
			bulkUpdateListenerStatus,
			bulkDeleteListeners,
			listenerModalShow,
			listenerFormMode,
			toggleListenerModalForm,
			setDetailCanvas
		}
	},
	{ persist: false }
)
