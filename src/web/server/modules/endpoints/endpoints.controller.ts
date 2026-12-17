// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type {
	IBulkEndpointDeleteItem,
	IBulkEndpointStatusItem
} from '@@/shared/types/endpoint.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

export async function handleBulkUpdateEndpointStatus(event: H3Event) {
	return runBulkClusterOperation<IBulkEndpointStatusItem, 'endpoint_id'>(event, {
		idKey: 'endpoint_id',
		defaultError: 'Failed to update endpoint status',
		validateItem: (item) => {
			if (item.adm_status !== 0 && item.adm_status !== 1) {
				return 'Invalid adm_status'
			}
			if (typeof item.name !== 'string' || !item.name.trim()) {
				return 'Endpoint name cannot be empty'
			}
			if (typeof item.host_id !== 'string' || !item.host_id.trim()) {
				return 'Missing host_id'
			}
			if (!item.config || typeof item.config !== 'object' || Array.isArray(item.config)) {
				return 'Invalid endpoint config'
			}
			return null
		},
		executeItem: async ({ item, id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/endpoints/${encodeURIComponent(id)}`,
				body: {
					host_id: item.host_id.trim(),
					name: item.name,
					config: item.config,
					adm_status: item.adm_status
				}
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to update endpoint status')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeleteEndpoints(event: H3Event) {
	return runBulkClusterOperation<IBulkEndpointDeleteItem, 'endpoint_id'>(event, {
		idKey: 'endpoint_id',
		defaultError: 'Failed to delete endpoint',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/endpoints/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete endpoint')
				}
			}
			return { ok: true }
		}
	})
}
