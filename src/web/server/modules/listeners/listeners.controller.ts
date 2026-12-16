// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type {
	IBulkListenerDeleteItem,
	IBulkListenerStatusItem
} from '@@/shared/types/listener.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

export async function handleBulkUpdateListenerStatus(event: H3Event) {
	return runBulkClusterOperation<IBulkListenerStatusItem, 'listener_id'>(event, {
		idKey: 'listener_id',
		defaultError: 'Failed to update listener status',
		validateItem: (item) => {
			if (item.adm_status !== 0 && item.adm_status !== 1) {
				return 'Invalid adm_status'
			}
			if (typeof item.name !== 'string' || !item.name.trim()) {
				return 'Listener name cannot be empty'
			}
			if (!item.config || typeof item.config !== 'object' || Array.isArray(item.config)) {
				return 'Invalid listener config'
			}
			return null
		},
		executeItem: async ({ item, id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/listeners/${encodeURIComponent(id)}`,
				body: {
					name: item.name,
					config: item.config,
					adm_status: item.adm_status,
					labels: item.labels ?? {},
					...(item.batch !== undefined ? { batch: item.batch } : {}),
					...(item.worker_count !== undefined ? { worker_count: item.worker_count } : {}),
					...(item.disable_cluster_forwarding !== undefined
						? { disable_cluster_forwarding: item.disable_cluster_forwarding }
						: {})
				}
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to update listener status')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeleteListeners(event: H3Event) {
	return runBulkClusterOperation<IBulkListenerDeleteItem, 'listener_id'>(event, {
		idKey: 'listener_id',
		defaultError: 'Failed to delete listener',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/listeners/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete listener')
				}
			}
			return { ok: true }
		}
	})
}
