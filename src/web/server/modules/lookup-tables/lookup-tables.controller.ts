// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import type {
	IBulkLookupTableDeleteItem,
	IBulkLookupTableStatusItem
} from '@@/shared/types/lookup-table.type'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess,
	runBulkClusterOperation
} from '@@/server/utils/bulk'

function isPlainObject(value: unknown): boolean {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

export async function handleBulkUpdateLookupTableStatus(event: H3Event) {
	return runBulkClusterOperation<IBulkLookupTableStatusItem, 'lookup_table_id'>(event, {
		idKey: 'lookup_table_id',
		defaultError: 'Failed to update lookup table status',
		validateItem: (item) => {
			if (item.adm_status !== 0 && item.adm_status !== 1) {
				return 'Invalid adm_status'
			}
			if (typeof item.name !== 'string' || !item.name.trim()) {
				return 'Lookup table name cannot be empty'
			}
			if (!isPlainObject(item.source)) {
				return 'Invalid lookup table source'
			}
			if (!isPlainObject(item.key)) {
				return 'Invalid lookup table key'
			}
			return null
		},
		executeItem: async ({ item, id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'PUT',
				path: `/api/v1/lookup-tables/${encodeURIComponent(id)}`,
				// PUT replaces the whole definition, and core rejects unknown fields
				body: {
					name: item.name,
					source: item.source,
					key: item.key,
					adm_status: item.adm_status,
					labels: item.labels ?? null
				}
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to update lookup table status')
				}
			}
			return { ok: true }
		}
	})
}

export async function handleBulkDeleteLookupTables(event: H3Event) {
	return runBulkClusterOperation<IBulkLookupTableDeleteItem, 'lookup_table_id'>(event, {
		idKey: 'lookup_table_id',
		defaultError: 'Failed to delete lookup table',
		validateItem: () => null,
		executeItem: async ({ id, cluster, clusterHeader, initialHeaders }) => {
			const { result } = await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders: initialHeaders,
				clusterHeader,
				method: 'DELETE',
				path: `/api/v1/lookup-tables/${encodeURIComponent(id)}`
			})

			if (!isUpstreamSuccess(result)) {
				return {
					ok: false,
					unauthorized: result.status === 401,
					error: extractUpstreamError(result, 'Failed to delete lookup table')
				}
			}
			return { ok: true }
		}
	})
}
