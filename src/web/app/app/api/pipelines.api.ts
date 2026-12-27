// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import type {
	CreatePipelineRequest,
	PatchPipelineInvitationsRequest,
	ResponseDataGetPipelineGraphResponse,
	ResponseDataGetPipelineNodeResponse,
	ResponseDataListPipelineInvitationsResponse,
	ResponseDataListPipelineResponse,
	ResponseDataPipelineDetail,
	ResponseDataTupleUnit,
	TransferPipelineOwnershipRequest,
	UpdatePipelineGraphRequest,
	UpdatePipelineNodeRequest,
	UpdatePipelineRequest
} from '@@/shared/generated/patrolliAPI.schemas.type'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type {
	IBulkPipelineBffResponse,
	IBulkPipelineDeleteRequest,
	IBulkPipelineUpdateRequest,
	IGetPipelineParams,
	IPipelineQueryParams
} from '@@/shared/types/pipeline.type'
import { httpService } from '@/app/services/http.service'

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
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataPipelineDetail | undefined> {
		return httpService.get(`${this.path}/${id}`, config, clusterURLs)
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
		return httpService.delete(
			`${this.path}/${id}`,
			{ rethrowErrors: true, suppressErrorStatuses: [404] },
			clusterURLs
		)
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

	async getPipelineInvitations(
		id: string,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ResponseDataListPipelineInvitationsResponse | undefined> {
		return httpService.get(`${this.path}/${id}/invitations`, config, clusterURLs)
	},

	/** Applies all changes or none. Core answers 204 without a body. */
	async patchPipelineInvitations(
		id: string,
		payload: PatchPipelineInvitationsRequest,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<void> {
		await httpService.patch(`${this.path}/${id}/invitations`, payload, config, clusterURLs)
	},

	/** Core answers 204 without a body. */
	async transferPipelineOwnership(
		id: string,
		payload: TransferPipelineOwnershipRequest,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<void> {
		await httpService.put(`${this.path}/${id}/owner`, payload, config, clusterURLs)
	}
}

export default pipelinesApi
