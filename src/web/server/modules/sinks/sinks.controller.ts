// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type { IBulkSinkDeleteItem, IBulkSinkStatusItem } from '@@/shared/types/sink.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

export async function handleBulkUpdateSinkStatus(event: H3Event) {
	return runBulkClusterOperation<IBulkSinkStatusItem, 'sink_id'>(event, {
		idKey: 'sink_id',
		defaultError: 'Failed to update sink status',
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
				path: `/api/v1/sinks/${encodedId}`
			})

			if (!isUpstreamSuccess(getRes) || !getRes.data?.data) {
				return {
					ok: false,
					unauthorized: getRes.status === 401,
					error: extractUpstreamError(getRes, 'Failed to fetch sink')
				}
			}

			const fetched = getRes.data.data
			const { result: putRes } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: effectiveHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/sinks/${encodedId}`,
				body: {
					name: fetched.name,
					adm_status: item.adm_status,
					batch: fetched.batch,
					channel: fetched.channel,
					config: fetched.config,
					labels: fetched.labels ?? {},
					inputs: Array.isArray(fetched.inputs) ? fetched.inputs : [],
					...(fetched.retry !== undefined && fetched.retry !== null
						? { retry: fetched.retry }
						: {}),
					...(fetched.worker_count !== undefined
						? { worker_count: fetched.worker_count }
						: {})
				}
			})

			if (!isUpstreamSuccess(putRes)) {
				return {
					ok: false,
					unauthorized: putRes.status === 401,
					error: extractUpstreamError(putRes, 'Failed to update sink status')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeleteSinks(event: H3Event) {
	return runBulkClusterOperation<IBulkSinkDeleteItem, 'sink_id'>(event, {
		idKey: 'sink_id',
		defaultError: 'Failed to delete sink',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/sinks/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete sink')
				}
			}
			return { ok: true }
		}
	})
}
