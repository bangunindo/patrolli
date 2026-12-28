// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	CreateUserRequest,
	IBulkUserBffResponse,
	IBulkUserDeleteRequest,
	IBulkUserUpdateRequest,
	IListUsersQueryParams,
	IUserSummaryApiResponse,
	ResponseDataCreateUserResponse,
	ResponseDataGetUserResponse,
	ResponseDataListUserResponse,
	ResponseDataTupleUnit,
	ResponseDataUpdateUserResponse,
	UpdateUserRequest
} from '@@/shared/types/user.type'
import { httpService } from '@/app/services/http.service'

const usersApi = {
	path: '/api/users',

	async getUsers(
		query?: IListUsersQueryParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataListUserResponse | undefined> {
		return httpService.get(
			this.path,
			{
				params: query ?? {},
				...config
			},
			clusterURLs
		)
	},

	async getUserById(
		userId: string,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataGetUserResponse | undefined> {
		return httpService.get(`${this.path}/${userId}`, config, clusterURLs)
	},

	async createUser(
		payload: CreateUserRequest,
		clusterURLs?: string[]
	): Promise<ResponseDataCreateUserResponse | undefined> {
		return httpService.post<ResponseDataCreateUserResponse>(
			this.path,
			payload,
			undefined,
			clusterURLs
		)
	},

	async updateUser(
		userId: string,
		payload: UpdateUserRequest,
		clusterURLs?: string[],
		params?: Record<string, any>
	): Promise<ResponseDataUpdateUserResponse | undefined> {
		return httpService.patch<ResponseDataUpdateUserResponse>(
			`${this.path}/${userId}`,
			payload,
			params ? { params } : undefined,
			clusterURLs
		)
	},

	async unlinkSso(
		userId: string,
		clusterURLs?: string[],
		username?: string
	): Promise<ResponseDataUpdateUserResponse | undefined> {
		return httpService.post<ResponseDataUpdateUserResponse>(
			`${this.path}/${userId}/unlink-sso`,
			username ? { username } : undefined,
			username ? { params: { username } } : undefined,
			clusterURLs
		)
	},

	async getUserSummary(clusterURLs?: string[]): Promise<IUserSummaryApiResponse | undefined> {
		return httpService.get(`${this.path}/summary`, undefined, clusterURLs)
	},

	async deleteUser(
		userId: string,
		clusterURLs?: string[],
		username?: string
	): Promise<ResponseDataTupleUnit | undefined> {
		try {
			return await httpService.delete(
				`${this.path}/${userId}`,
				username ? { params: { username } } : undefined,
				clusterURLs
			)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete user')
		}
	},

	async bulkUpdateUsers(
		payload: IBulkUserUpdateRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkUserBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-update`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeleteUsers(
		payload: IBulkUserDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkUserBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default usersApi
