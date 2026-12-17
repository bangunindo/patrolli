// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type { IBulkHostDeleteItem, IBulkHostUpdateItem } from '@@/shared/types/host.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

export async function handleBulkUpdateHosts(event: H3Event) {
	return runBulkClusterOperation<IBulkHostUpdateItem, 'host_id'>(event, {
		idKey: 'host_id',
		defaultError: 'Failed to update host',
		validateItem: (item) => {
			if (typeof item.name !== 'string' || !item.name.trim()) {
				return 'Host name cannot be empty'
			}
			if (item.adm_status !== 0 && item.adm_status !== 1) {
				return 'Invalid adm_status'
			}
			if (
				item.labels !== undefined &&
				(item.labels === null ||
					typeof item.labels !== 'object' ||
					Array.isArray(item.labels))
			) {
				return 'Invalid labels'
			}
			return null
		},
		executeItem: async ({ item, id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/hosts/${encodeURIComponent(id)}`,
				body: {
					name: item.name,
					adm_status: item.adm_status,
					labels: item.labels ?? {}
				}
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to update host')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeleteHosts(event: H3Event) {
	return runBulkClusterOperation<IBulkHostDeleteItem, 'host_id'>(event, {
		idKey: 'host_id',
		defaultError: 'Failed to delete host',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/hosts/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete host')
				}
			}
			return { ok: true }
		}
	})
}
