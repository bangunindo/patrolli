// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { httpService } from '@/app/services/http.service'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IBulkItemBffResponse,
	IBulkItemDeleteRequest,
	IBulkItemStatusRequest,
	IExecuteNowResponse,
	IItemByStateListParams,
	IItemByStateListResponse,
	IItemForm,
	IItemIpStatsParams,
	IItemIPStatsResponse,
	IItemListParams,
	IItemListResponse,
	IItemResponse
} from '@@/shared/types/item.type'
import type { AxiosRequestConfig } from 'axios'

const itemsApi = {
	path: '/api/items',

	async getItems(
		query?: IItemListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IItemListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				...config,
				params: query ?? {}
			},
			clusterURLs
		)
	},

	async getItemsByState(
		query: IItemByStateListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IItemByStateListResponse | undefined> {
		return httpService.get(
			`${this.path}/by-state`,
			{
				...config,
				params: query
			},
			clusterURLs
		)
	},

	async getItemIpStats(
		itemId: string,
		query: IItemIpStatsParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IItemIPStatsResponse | undefined> {
		return httpService.get(
			`${this.path}/${itemId}/ip-stats`,
			{ ...config, params: query },
			clusterURLs
		)
	},

	async createItemForHost(
		hostId: string,
		payload?: IItemForm,
		clusterURLs?: string[]
	): Promise<IItemResponse | undefined> {
		return httpService.post(
			`${this.path}/host/${hostId}`,
			payload ?? {},
			undefined,
			clusterURLs
		)
	},

	async createItemForTemplate(
		templateId: string,
		payload?: IItemForm,
		clusterURLs?: string[]
	): Promise<IItemResponse | undefined> {
		return httpService.post(
			`${this.path}/template/${templateId}`,
			payload ?? {},
			undefined,
			clusterURLs
		)
	},

	async getItemById(itemId: string, clusterURLs?: string[]): Promise<IItemResponse | undefined> {
		return httpService.get(`${this.path}/${itemId}`, {}, clusterURLs)
	},

	async updateItemHost(
		itemId: string,
		payload: IItemForm,
		clusterURLs?: string[]
	): Promise<IItemResponse | undefined> {
		return httpService.put(`${this.path}/${itemId}/host`, payload, undefined, clusterURLs)
	},

	async updateItemApliedTemplate(
		itemId: string,
		payload: IItemForm,
		clusterURLs?: string[]
	): Promise<IItemResponse | undefined> {
		return httpService.put(
			`${this.path}/${itemId}/applied-template`,
			payload,
			undefined,
			clusterURLs
		)
	},

	async updateItemTemplate(
		itemId: string,
		payload: IItemForm,
		clusterURLs?: string[]
	): Promise<IItemResponse | undefined> {
		return httpService.put(`${this.path}/${itemId}/template`, payload, undefined, clusterURLs)
	},

	async deleteItem(itemId: string, clusterURLs?: string[]): Promise<IItemResponse | undefined> {
		try {
			return await httpService.delete(`${this.path}/${itemId}`, undefined, clusterURLs)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete item')
		}
	},

	async executeNow(
		itemId: string,
		clusterURLs?: string[]
	): Promise<IExecuteNowResponse | undefined> {
		return httpService.post<IExecuteNowResponse>(
			`${this.path}/${itemId}/execute-now`,
			undefined,
			{
				suppressSuccessToast: true,
				suppressErrorToast: true
			},
			clusterURLs
		)
	},

	async bulkUpdateItemStatus(
		payload: IBulkItemStatusRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkItemBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-status`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeleteItems(
		payload: IBulkItemDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkItemBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default itemsApi
