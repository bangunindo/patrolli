// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type {
	IBulkPipelineDeleteItem,
	IBulkPipelineUpdateItem
} from '@@/shared/types/pipeline.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

export async function handleBulkUpdatePipelines(event: H3Event) {
	return runBulkClusterOperation<IBulkPipelineUpdateItem, 'pipeline_id'>(event, {
		idKey: 'pipeline_id',
		defaultError: 'Failed to update pipeline status',
		validateItem: (item) => {
			if (item.adm_status !== 0 && item.adm_status !== 1) {
				return 'Invalid adm_status'
			}
			return null
		},
		executeItem: async ({ item, id, cluster, clusterHeader, initialHeaders }) => {
			const encodedId = encodeURIComponent(id)
			const { result: getRes, effectiveHeaders } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'GET',
				path: `/api/v1/pipelines/${encodedId}`
			})

			if (!isUpstreamSuccess(getRes) || !getRes.data?.data) {
				return {
					ok: false,
					unauthorized: getRes.status === 401,
					error: extractUpstreamError(getRes, 'Failed to fetch pipeline')
				}
			}

			const fetched = getRes.data.data
			const { result: putRes } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: effectiveHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/pipelines/${encodedId}`,
				body: {
					name: fetched.name,
					adm_status: item.adm_status,
					host_ids: Array.isArray(fetched.host_ids) ? fetched.host_ids : [],
					sink_ids: Array.isArray(fetched.sink_ids) ? fetched.sink_ids : [],
					last_updated: fetched.last_updated,
					force: true
				}
			})

			if (!isUpstreamSuccess(putRes)) {
				return {
					ok: false,
					unauthorized: putRes.status === 401,
					error: extractUpstreamError(putRes, 'Failed to update pipeline status')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeletePipelines(event: H3Event) {
	return runBulkClusterOperation<IBulkPipelineDeleteItem, 'pipeline_id'>(event, {
		idKey: 'pipeline_id',
		defaultError: 'Failed to delete pipeline',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/pipelines/${encodeURIComponent(id)}`
			})

			// 404 means it is already gone or hidden, same as in a single delete.
			if (!isUpstreamSuccess(result) && result.status !== 404) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete pipeline')
				}
			}
			return { ok: true }
		}
	})
}
