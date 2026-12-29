// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IBulkLookupTableBffResponse,
	IBulkLookupTableDeleteRequest,
	IBulkLookupTableStatusRequest,
	ILookupTableForm,
	ILookupTableListParams,
	ILookupTableListResponse,
	ILookupTableResponse
} from '@@/shared/types/lookup-table.type'
import { httpService } from '@/app/services/http.service'

const lookupTablesApi = {
	path: '/api/lookup-tables',

	async getLookupTables(
		query?: ILookupTableListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ILookupTableListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				...config,
				params: query ?? {}
			},
			clusterURLs
		)
	},

	async getLookupTableById(
		lookupTableId: string,
		clusterURLs?: string[]
	): Promise<ILookupTableResponse | undefined> {
		return httpService.get(`${this.path}/${lookupTableId}`, {}, clusterURLs)
	},

	async createLookupTable(
		payload: ILookupTableForm,
		clusterURLs?: string[]
	): Promise<ILookupTableResponse | undefined> {
		return httpService.post(this.path, payload, undefined, clusterURLs)
	},

	async updateLookupTable(
		lookupTableId: string,
		payload: ILookupTableForm,
		clusterURLs?: string[]
	): Promise<ILookupTableResponse | undefined> {
		return httpService.put(`${this.path}/${lookupTableId}`, payload, undefined, clusterURLs)
	},

	// Core answers 204 without a body, so there is no `success` flag to check:
	// resolving means deleted, and rethrowErrors makes every failure reject.
	async deleteLookupTable(lookupTableId: string, clusterURLs?: string[]): Promise<void> {
		await httpService.delete(
			`${this.path}/${lookupTableId}`,
			{ rethrowErrors: true },
			clusterURLs
		)
	},

	async bulkUpdateLookupTableStatus(
		payload: IBulkLookupTableStatusRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkLookupTableBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-status`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeleteLookupTables(
		payload: IBulkLookupTableDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkLookupTableBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default lookupTablesApi
