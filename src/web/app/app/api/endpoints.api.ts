// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IBulkEndpointBffResponse,
	IBulkEndpointDeleteRequest,
	IBulkEndpointStatusRequest,
	IEndpointForm,
	IEndpointListParams,
	IEndpointListResponse,
	IEndpointResponse
} from '@@/shared/types/endpoint.type'
import { httpService } from '@/app/services/http.service'

const endpointsApi = {
	path: '/api/endpoints',

	async getEndpoints(
		query?: IEndpointListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IEndpointListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				...config,
				params: query ?? {}
			},
			clusterURLs
		)
	},

	async createEndpoint(
		payload: IEndpointForm,
		clusterURLs?: string[]
	): Promise<IEndpointResponse | undefined> {
		return httpService.post(this.path, payload, undefined, clusterURLs)
	},

	async updateEndpoint(
		endpointId: string,
		payload: IEndpointForm,
		clusterURLs?: string[]
	): Promise<IEndpointResponse | undefined> {
		return httpService.put(`${this.path}/${endpointId}`, payload, undefined, clusterURLs)
	},

	async deleteEndpoint(
		endpointId: string,
		clusterURLs?: string[]
	): Promise<IEndpointResponse | undefined> {
		try {
			return await httpService.delete(`${this.path}/${endpointId}`, undefined, clusterURLs)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete endpoint')
		}
	},

	async bulkUpdateEndpointStatus(
		payload: IBulkEndpointStatusRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkEndpointBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-status`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeleteEndpoints(
		payload: IBulkEndpointDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkEndpointBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default endpointsApi
