// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import type {
	CreatePipelineRequest,
	ResponseDataGetPipelineGraphResponse,
	ResponseDataGetPipelineNodeResponse,
	ResponseDataListPipelineResponse,
	ResponseDataPipelineDetail,
	ResponseDataTupleUnit,
	UpdatePipelineGraphRequest,
	UpdatePipelineNodeRequest,
	UpdatePipelineRequest
} from '@@/shared/generated/patrolliAPI.schemas.type'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IInvitePipelineMembersRequest,
	IPipelineAccessResponse,
	IRemovePipelineMembersRequest,
	IUpdatePipelineMembersRequest
} from '@@/shared/types/pipeline-access.type'
import type {
	IBulkPipelineBffResponse,
	IBulkPipelineDeleteRequest,
	IBulkPipelineUpdateRequest,
	IGetPipelineParams,
	IPipelineQueryParams
} from '@@/shared/types/pipeline.type'
import { httpService } from '@/app/services/http.service'

// The access modal shows its own toasts and inline errors, so skip the global ones
// and rethrow so the store can read the error detail.
const ACCESS_REQUEST_CONFIG: AxiosRequestConfig = {
	suppressSuccessToast: true,
	suppressErrorToast: true,
	rethrowErrors: true
}

const pipelinesApi = {
	path: '/api/pipelines',

	async getPipelines(
		query?: IPipelineQueryParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataListPipelineResponse | undefined> {
		return httpService.get(
			this.path,
			{
				params: query ?? {},
				...config
			},
			clusterURLs
		)
	},

	async getPipelineById(
		id: string,
		clusterURLs?: string[]
	): Promise<ResponseDataPipelineDetail | undefined> {
		return httpService.get(`${this.path}/${id}`, undefined, clusterURLs)
	},

	async createPipeline(
		payload: CreatePipelineRequest,
		clusterURLs?: string[]
	): Promise<ResponseDataPipelineDetail | undefined> {
		return httpService.post(this.path, payload, undefined, clusterURLs)
	},

	async updatePipeline(
		id: string,
		payload: UpdatePipelineRequest,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataPipelineDetail | undefined> {
		return httpService.put(`${this.path}/${id}`, payload, config, clusterURLs)
	},

	async deletePipeline(
		id: string,
		clusterURLs?: string[]
	): Promise<ResponseDataTupleUnit | undefined> {
		try {
			return await httpService.delete(`${this.path}/${id}`, undefined, clusterURLs)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete pipeline')
		}
	},

	async getPipelineGraph(
		params: IGetPipelineParams & { canvas_id: string },
		clusterURLs?: string[]
	): Promise<ResponseDataGetPipelineGraphResponse | undefined> {
		return httpService.get(
			`${this.path}/${params.pipeline_id}/canvases/${params.canvas_id}/graph`,
			undefined,
			clusterURLs
		)
	},

	async updatePipelineGraph(
		params: IGetPipelineParams & { canvas_id: string },
		payload: UpdatePipelineGraphRequest,
		clusterURLs?: string[]
	): Promise<ResponseDataGetPipelineGraphResponse | undefined> {
		return httpService.put(
			`${this.path}/${params.pipeline_id}/canvases/${params.canvas_id}/graph`,
			payload,
			undefined,
			clusterURLs
		)
	},

	async getPipelineNode(
		params: IGetPipelineParams & {
			canvas_id: string
			node_id: string
			query?: { name?: string; limit?: number; offset?: number }
		},
		clusterURLs?: string[]
	): Promise<ResponseDataGetPipelineNodeResponse | undefined> {
		return httpService.get(
			`${this.path}/${params.pipeline_id}/canvases/${params.canvas_id}/nodes/${params.node_id}`,
			params.query ? { params: params.query } : undefined,
			clusterURLs
		)
	},

	async updatePipelineNode(
		params: IGetPipelineParams & { canvas_id: string; node_id: string },
		payload: UpdatePipelineNodeRequest,
		clusterURLs?: string[]
	): Promise<ResponseDataGetPipelineNodeResponse | undefined> {
		return httpService.put(
			`${this.path}/${params.pipeline_id}/canvases/${params.canvas_id}/nodes/${params.node_id}`,
			payload,
			undefined,
			clusterURLs
		)
	},

	async bulkUpdatePipelines(
		payload: IBulkPipelineUpdateRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkPipelineBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-update`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async bulkDeletePipelines(
		payload: IBulkPipelineDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkPipelineBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	},

	async getPipelineAccess(
		id: string,
		clusterURLs?: string[]
	): Promise<IPipelineAccessResponse | undefined> {
		return httpService.get(`${this.path}/${id}/access`, ACCESS_REQUEST_CONFIG, clusterURLs)
	},

	async invitePipelineMembers(
		id: string,
		payload: IInvitePipelineMembersRequest,
		clusterURLs?: string[]
	): Promise<IPipelineAccessResponse | undefined> {
		return httpService.post(
			`${this.path}/${id}/access/members`,
			payload,
			ACCESS_REQUEST_CONFIG,
			clusterURLs
		)
	},

	async updatePipelineMembers(
		id: string,
		payload: IUpdatePipelineMembersRequest,
		clusterURLs?: string[]
	): Promise<IPipelineAccessResponse | undefined> {
		return httpService.patch(
			`${this.path}/${id}/access/members`,
			payload,
			ACCESS_REQUEST_CONFIG,
			clusterURLs
		)
	},

	async removePipelineMembers(
		id: string,
		payload: IRemovePipelineMembersRequest,
		clusterURLs?: string[]
	): Promise<IPipelineAccessResponse | undefined> {
		return httpService.post(
			`${this.path}/${id}/access/members/remove`,
			payload,
			ACCESS_REQUEST_CONFIG,
			clusterURLs
		)
	}
}

export default pipelinesApi
