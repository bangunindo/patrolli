// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import { setResponseStatus } from 'h3'
import {
	getClustersConfig,
	handleClusterMutation,
	resolveClusterTargets
} from '@@/server/services/cluster.service'
import {
	executeClusterRequestsWithAuthRetry,
	executeSingleClusterRequestWithAuthRetry
} from '@@/server/services/auth-refresh.service'
import {
	capMergedPaginationItems,
	distributePagination,
	rebalancePaginationResponses
} from '@@/server/utils/pagination'
import { handleSingleClusterResponse, mergeDynamicResponses } from '@@/server/utils/response'
import { forwardProxyToCluster } from './proxy.api'
import { extractProxyContext } from './proxy.utils'

/**
 * Handles GET /api/[...path] multi-cluster scatter-gather proxy
 */
export async function handleProxyGet(event: H3Event) {
	const { method, fullApiPath, reqHeaders, query, clusterHeader } = extractProxyContext(event)

	const allClusters = getClustersConfig(event)
	const targetClusters = resolveClusterTargets(clusterHeader, allClusters)

	if (targetClusters.length === 0) {
		const errorPayload = {
			status_code: 502,
			success: false,
			error: {
				title: 'Bad Gateway',
				detail: 'No clusters configured. Please configure clusters in config-web.yaml or environment variables.'
			}
		}
		setResponseStatus(event, 502)
		return errorPayload
	}

	const singleTarget = targetClusters[0]
	if (targetClusters.length === 1 && singleTarget) {
		const { result } = await executeSingleClusterRequestWithAuthRetry(event, {
			item: singleTarget,
			reqHeaders,
			clusterHeader,
			execute: (cluster, headers) =>
				forwardProxyToCluster(cluster, fullApiPath, {
					method,
					headers,
					query
				})
		})
		return handleSingleClusterResponse(event, singleTarget, result)
	}

	const limit = query.limit !== undefined ? Number(query.limit) : undefined
	const offset = query.offset !== undefined ? Number(query.offset) : undefined
	const isPaginated =
		typeof limit === 'number' &&
		Number.isFinite(limit) &&
		limit > 0 &&
		typeof offset === 'number' &&
		Number.isFinite(offset) &&
		offset >= 0 &&
		targetClusters.length > 1

	if (!isPaginated) {
		const { results: responses } = await executeClusterRequestsWithAuthRetry(event, {
			items: targetClusters,
			reqHeaders,
			clusterHeader,
			execute: async (cluster, headers) => {
				const res = await forwardProxyToCluster(cluster, fullApiPath, {
					method,
					headers,
					query
				})
				return { cluster, data: res.data, status: res.status }
			}
		})
		const merged = mergeDynamicResponses(responses)
		const finalStatus = merged.status_code || 200
		setResponseStatus(event, finalStatus)
		return merged
	}

	// Paginated scatter-gather
	const nodeCount = targetClusters.length
	const requestPlans = targetClusters.map((cluster, index) => {
		const distributed = distributePagination(offset, limit, nodeCount, index)
		// Endpoints such as /items/by-state reject limit < 1, and querying every cluster preserves total and unreachable_nodes before capping.
		const upstreamLimit = Math.max(1, distributed.limit)
		const localQuery = {
			...query,
			offset: distributed.offset,
			limit: upstreamLimit
		}
		return {
			cluster,
			localQuery,
			localOffset: distributed.offset,
			localLimit: upstreamLimit
		}
	})

	const { results: initialResponses, effectiveHeaders } =
		await executeClusterRequestsWithAuthRetry(event, {
			items: requestPlans,
			reqHeaders,
			clusterHeader,
			execute: async (plan, headers) => {
				const res = await forwardProxyToCluster(plan.cluster, fullApiPath, {
					method,
					headers,
					query: plan.localQuery
				})
				return {
					cluster: plan.cluster,
					plan: {
						localOffset: plan.localOffset,
						localLimit: plan.localLimit
					},
					localQuery: plan.localQuery,
					data: res.data,
					status: res.status
				}
			}
		})

	const mergedResult = mergeDynamicResponses(
		initialResponses.map((r) => ({
			cluster: r.cluster,
			data: r.data,
			status: r.status
		}))
	)

	capMergedPaginationItems(mergedResult, limit)

	await rebalancePaginationResponses({
		mergedResult,
		initialResponses,
		fullApiPath,
		method,
		reqHeaders: effectiveHeaders,
		query,
		offset,
		limit
	})

	const finalStatus = mergedResult.status_code || 200
	setResponseStatus(event, finalStatus)
	return mergedResult
}

/**
 * Handles mutation methods (POST, PUT, PATCH, DELETE) on /api/[...path]
 */
export async function handleProxyMutation(event: H3Event) {
	return handleClusterMutation(event)
}
