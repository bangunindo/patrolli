// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IBulkListenerBffResponse,
	IBulkListenerDeleteRequest,
	IBulkListenerStatusRequest,
	IListenerForm,
	IListenerListParams,
	IListenerListResponse,
	IListenerResponse
} from '@@/shared/types/listener.type'
import { httpService } from '@/app/services/http.service'

const listenerApi = {
	path: '/api/listeners',

	async getListeners(
		query?: IListenerListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IListenerListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				...config,
				params: query ?? {}
			},
			clusterURLs
		)
	},

	async createListener(
		payload: IListenerForm,
		clusterURLs?: string[]
	): Promise<IListenerResponse | undefined> {
		return httpService.post(this.path, payload, undefined, clusterURLs)
	},

	async updateListener(
		listenerId: string,
		payload: IListenerForm,
		clusterURLs?: string[]
	): Promise<IListenerResponse | undefined> {
		return httpService.put(`${this.path}/${listenerId}`, payload, undefined, clusterURLs)
	},

	async deleteListener(
		listenerId: string,
		clusterURLs?: string[]
	): Promise<IListenerResponse | undefined> {
		try {
			return await httpService.delete(`${this.path}/${listenerId}`, undefined, clusterURLs)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete listener')
		}
	},

	async bulkUpdateListenerStatus(
		payload: IBulkListenerStatusRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkListenerBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-status`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeleteListeners(
		payload: IBulkListenerDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkListenerBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default listenerApi
