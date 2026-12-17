// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type { IBulkItemDeleteItem, IBulkItemStatusItem } from '@@/shared/types/item.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

function buildStatusUpdateRequest(
	itemId: string,
	admStatus: number,
	fetched: Record<string, any>
): { path: string; body: Record<string, any> } {
	const encodedId = encodeURIComponent(itemId)
	const hasHost = Boolean(fetched.host_id)
	const hasTemplateItem = Boolean(fetched.template_item_id)

	const path = hasHost
		? hasTemplateItem
			? `/api/v1/items/${encodedId}/applied-template`
			: `/api/v1/items/${encodedId}/host`
		: `/api/v1/items/${encodedId}/template`

	const body: Record<string, any> = {
		adm_status: admStatus,
		flags: fetched.flags ?? 0,
		labels: fetched.labels ?? {},
		name: fetched.name ?? null,
		schedule: fetched.schedule ?? null,
		timeout_ms: fetched.timeout_ms ?? null,
		config: fetched.config ?? null,
		...(fetched.retry !== undefined ? { retry: fetched.retry } : {})
	}

	if (hasHost) {
		body.endpoint_id = fetched.endpoint_id ?? null
		body.listener_id = fetched.listener_id ?? null
	}

	return { path, body }
}

export async function handleBulkUpdateItemStatus(event: H3Event) {
	return runBulkClusterOperation<IBulkItemStatusItem, 'item_id'>(event, {
		idKey: 'item_id',
		defaultError: 'Failed to update item status',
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
				path: `/api/v1/items/${encodedId}`
			})

			if (!isUpstreamSuccess(getRes) || !getRes.data?.data) {
				return {
					ok: false,
					unauthorized: getRes.status === 401,
					error: extractUpstreamError(getRes, 'Failed to fetch item')
				}
			}

			const req = buildStatusUpdateRequest(id, item.adm_status, getRes.data.data)
			const { result: putRes } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: effectiveHeaders,
				clusterHeader,
				method: 'PUT',
				path: req.path,
				body: req.body
			})

			if (!isUpstreamSuccess(putRes)) {
				return {
					ok: false,
					unauthorized: putRes.status === 401,
					error: extractUpstreamError(putRes, 'Failed to update item status')
				}
			}

			return { ok: true }
		}
	})
}

export async function handleBulkDeleteItems(event: H3Event) {
	return runBulkClusterOperation<IBulkItemDeleteItem, 'item_id'>(event, {
		idKey: 'item_id',
		defaultError: 'Failed to delete item',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/items/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete item')
				}
			}

			return { ok: true }
		}
	})
}
