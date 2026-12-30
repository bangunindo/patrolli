// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import lookupTablesApi from '@/app/api/lookup-tables.api'
import { extractApiErrorMessage } from '@/app/helpers/api-error.helper'
import {
	createClusterEntityMatcher,
	fetchAllMatchingEntities,
	runBulkEntityBatches,
	type IBulkEntityActionProgress,
	type IBulkEntityActionResult
} from '@/app/helpers/bulk.helper'
import type { TAdmStatus } from '@@/shared/types/api.type'
import { FormMode } from '@@/shared/types/app.type'
import type {
	ILookupTable,
	ILookupTableForm,
	ILookupTableListParams
} from '@@/shared/types/lookup-table.type'

export const useLookupTableStore = defineStore(
	'lookup-tables',
	() => {
		const lookupTables = ref<ILookupTable[]>([])
		const currentLookupTable = ref<ILookupTable | null>(null)
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<ILookupTableListParams>({
			name: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows
		})
		const loading = reactive({
			table: false,
			form: false
		})
		const error = ref<string | null>(null)
		const tableError = ref<string | null>(null)

		// Only the latest list request may write to the state
		let tableRequestId = 0
		let activeClusterURLs: string[] | undefined = undefined

		const resetFilter = () => {
			tableRequestId++
			activeClusterURLs = undefined
			filter.name = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			pagination.totalRecords = 0
			lookupTables.value = []
			tableError.value = null
			loading.table = false
		}

		// Core matches the name as is, so a stray space would find nothing
		const getListParams = (): ILookupTableListParams => ({
			...filter,
			name: filter.name?.trim() || undefined
		})

		const fetchLookupTables = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			activeClusterURLs = clusterURLs ? [...clusterURLs] : undefined
			loading.table = true
			error.value = null
			tableError.value = null

			try {
				const response = await lookupTablesApi.getLookupTables(getListParams(), clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					lookupTables.value = response.data.lookup_tables
					pagination.totalRecords = response.data.total ?? 0
				} else {
					tableError.value = 'Failed to fetch lookup tables'
					error.value = tableError.value
				}
			} catch (err) {
				if (requestId !== tableRequestId) return
				tableError.value = extractApiErrorMessage(err, 'Failed to fetch lookup tables')
				error.value = tableError.value
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchAllMatchingLookupTables = async (
			clusterURLs?: string[],
			batchSize = 200
		): Promise<ILookupTable[]> =>
			fetchAllMatchingEntities<ILookupTable>({
				batchSize,
				defaultError: 'Failed to fetch all matching lookup tables',
				getId: (t) => t.lookup_table_id,
				getClusterUrl: (t) => t.cluster_url,
				fetchPage: async (offset, limit) => {
					const response = await lookupTablesApi.getLookupTables(
						{ ...getListParams(), limit, offset },
						clusterURLs,
						{ suppressErrorToast: true, rethrowErrors: true }
					)
					return {
						success: response?.success,
						items: response?.data?.lookup_tables ?? [],
						total: response?.data?.total ?? 0,
						error: response?.error?.detail || response?.error?.title
					}
				}
			})

		const createLookupTable = async (payload: ILookupTableForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await lookupTablesApi.createLookupTable(payload, clusterURLs)
				if (response?.success) {
					await fetchLookupTables(activeClusterURLs)
					return response
				}
			} catch (err) {
				error.value = extractApiErrorMessage(err, 'Failed to create lookup table')
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateLookupTable = async (
			lookupTableId: string,
			payload: ILookupTableForm,
			clusterURLs?: string[]
		) => {
			loading.form = true
			error.value = null
			try {
				const response = await lookupTablesApi.updateLookupTable(
					lookupTableId,
					payload,
					clusterURLs
				)
				if (response?.success) {
					await fetchLookupTables(activeClusterURLs)
					return response
				}
			} catch (err) {
				error.value = extractApiErrorMessage(err, 'Failed to update lookup table')
				throw err
			} finally {
				loading.form = false
			}
		}

		// Resolves once deleted, throws otherwise: core's 204 carries no response body
		const deleteLookupTable = async (
			lookupTableId: string,
			clusterURLs?: string[]
		): Promise<void> => {
			loading.form = true
			error.value = null
			try {
				await lookupTablesApi.deleteLookupTable(lookupTableId, clusterURLs)
				// The same ID may exist on another cluster, so only drop the targeted rows
				lookupTables.value = lookupTables.value.filter(
					(t) =>
						t.lookup_table_id !== lookupTableId ||
						(!!clusterURLs?.length &&
							!!t.cluster_url &&
							!clusterURLs.includes(t.cluster_url))
				)
			} catch (err) {
				error.value = extractApiErrorMessage(err, 'Failed to delete lookup table')
				throw err
			} finally {
				loading.form = false
			}
		}

		const bulkUpdateLookupTableStatus = async (
			targetLookupTables: ILookupTable[],
			admStatus: TAdmStatus,
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<ILookupTable>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetLookupTables,
				idKey: 'lookup_table_id',
				getId: (t) => t.lookup_table_id,
				getClusterUrl: (t) => t.cluster_url,
				defaultError: 'Failed to update lookup table status',
				executeBatch: (batch) =>
					lookupTablesApi.bulkUpdateLookupTableStatus(
						{
							items: batch.map((table) => ({
								lookup_table_id: table.lookup_table_id,
								name: table.name,
								source: table.source,
								key: table.key,
								labels: table.labels,
								adm_status: admStatus,
								...(table.cluster_url ? { cluster_url: table.cluster_url } : {})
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
					(t) => t.lookup_table_id,
					(t) => t.cluster_url
				)
				lookupTables.value = lookupTables.value.map((t) =>
					matches(t) ? { ...t, adm_status: admStatus } : t
				)
			}

			return { succeeded, failed }
		}

		const bulkDeleteLookupTables = async (
			targetLookupTables: ILookupTable[],
			onProgress?: (progress: IBulkEntityActionProgress) => void
		): Promise<IBulkEntityActionResult<ILookupTable>> => {
			const { succeeded, failed } = await runBulkEntityBatches({
				targetItems: targetLookupTables,
				idKey: 'lookup_table_id',
				getId: (t) => t.lookup_table_id,
				getClusterUrl: (t) => t.cluster_url,
				defaultError: 'Failed to delete lookup table',
				executeBatch: (batch) =>
					lookupTablesApi.bulkDeleteLookupTables(
						{
							items: batch.map((table) => ({
								lookup_table_id: table.lookup_table_id,
								...(table.cluster_url ? { cluster_url: table.cluster_url } : {})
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
					(t) => t.lookup_table_id,
					(t) => t.cluster_url
				)
				lookupTables.value = lookupTables.value.filter((t) => !matches(t))
			}

			return { succeeded, failed }
		}

		const lookupTableModalShow = ref<boolean>(false)
		const lookupTableFormMode = ref<FormMode>(FormMode.ADD)
		const toggleLookupTableModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			lookupTable: ILookupTable | null = null
		) => {
			lookupTableModalShow.value = value
			lookupTableFormMode.value = formMode
			currentLookupTable.value = lookupTable
		}

		return {
			filter,
			pagination,
			lookupTables,
			currentLookupTable,
			loading,
			error,
			tableError,
			resetFilter,
			fetchLookupTables,
			fetchAllMatchingLookupTables,
			createLookupTable,
			updateLookupTable,
			deleteLookupTable,
			bulkUpdateLookupTableStatus,
			bulkDeleteLookupTables,
			lookupTableModalShow,
			lookupTableFormMode,
			toggleLookupTableModalForm
		}
	},
	{ persist: false }
)
