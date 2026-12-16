// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { getRequestHeaders, readBody, setResponseStatus, type H3Event } from 'h3'
import { BULK_BATCH_SIZE, BULK_CLUSTER_CONCURRENCY } from '@@/shared/constants/bulk.constant'
import type { ICluster } from '@@/shared/types/cluster.type'
import {
	executeSingleClusterRequestWithAuthRetry,
	resolveEffectiveRequestHeaders
} from '@@/server/services/auth-refresh.service'
import {
	forwardToCluster,
	getClustersConfig,
	matchClusterTargets
} from '@@/server/services/cluster.service'

export function extractUpstreamError(res: { status: number; data: any }, fallback: string): string {
	return (
		res.data?.error?.detail ||
		res.data?.error?.title ||
		res.data?.message ||
		`${fallback} (HTTP ${res.status})`
	)
}

export function isUpstreamSuccess(res: { status: number; data: any }): boolean {
	return res.status >= 200 && res.status < 300 && res.data?.success !== false
}

function resolveSingleClusterTarget(
	requestedCluster: string | null,
	allClusters: ICluster[]
): { cluster?: ICluster; error?: string } {
	if (requestedCluster && requestedCluster.trim()) {
		const matched = matchClusterTargets(requestedCluster, allClusters)
		if (matched.length === 1) {
			return { cluster: matched[0] }
		}
		if (matched.length > 1) {
			return { error: 'Cluster target is ambiguous' }
		}
		return { error: 'Cluster not found or unauthorized' }
	}

	if (allClusters.length === 1) {
		return { cluster: allClusters[0] }
	}
	return { error: 'Cluster target is required in multi-cluster mode' }
}

async function runWithConcurrency<T>(
	items: T[],
	concurrency: number,
	worker: (item: T) => Promise<void>
): Promise<void> {
	let index = 0
	const workerCount = Math.min(Math.max(1, concurrency), items.length)
	const workers = Array.from({ length: workerCount }, async () => {
		while (index < items.length) {
			const current = items[index++]
			if (current !== undefined) {
				await worker(current)
			}
		}
	})
	await Promise.all(workers)
}

export interface BulkExecuteItemContext<TItem> {
	item: TItem
	id: string
	cluster: ICluster
	clusterHeader: string | null
	initialHeaders: Record<string, string>
}

export interface BulkExecuteItemResult {
	ok: boolean
	unauthorized?: boolean
	error?: string
}

export async function runBulkClusterOperation<
	TItem extends Record<string, any>,
	TIdKey extends string
>(
	event: H3Event,
	options: {
		idKey: TIdKey
		defaultError: string
		validateItem: (item: TItem) => string | null
		executeItem: (ctx: BulkExecuteItemContext<TItem>) => Promise<BulkExecuteItemResult>
	}
) {
	let body: Record<string, any> = {}
	try {
		body = (await readBody(event)) || {}
	} catch {
		body = {}
	}

	const items = body?.items
	if (!Array.isArray(items) || items.length === 0) {
		setResponseStatus(event, 400)
		return {
			status_code: 400,
			success: false,
			error: {
				title: 'Validation error',
				detail: 'items must be a non-empty array'
			}
		}
	}

	if (items.length > BULK_BATCH_SIZE) {
		setResponseStatus(event, 400)
		return {
			status_code: 400,
			success: false,
			error: {
				title: 'Validation error',
				detail: `items cannot exceed ${BULK_BATCH_SIZE} per request`
			}
		}
	}

	const reqHeaders = getRequestHeaders(event)
	const clusterHeader = (reqHeaders['x-cluster-url'] as string | undefined) || null
	const allClusters = getClustersConfig(event)

	if (allClusters.length === 0) {
		setResponseStatus(event, 502)
		return {
			status_code: 502,
			success: false,
			error: {
				title: 'Bad Gateway',
				detail: 'No clusters configured.'
			}
		}
	}

	const succeeded: Array<Record<string, any>> = []
	const failed: Array<Record<string, any>> = []
	const clusterGroups = new Map<string, { cluster: ICluster; items: TItem[] }>()
	const seenKeys = new Set<string>()
	let upstreamAttemptCount = 0
	let upstreamUnauthorizedCount = 0
	let firstUnauthorizedError: string | null = null

	for (const rawItem of items as TItem[]) {
		const rawId = rawItem?.[options.idKey]
		const id = typeof rawId === 'string' ? rawId.trim() : ''
		const rawClusterUrl =
			typeof rawItem?.cluster_url === 'string' && rawItem.cluster_url.trim()
				? rawItem.cluster_url.trim()
				: undefined
		if (!id || id === '.' || id === '..') {
			failed.push({
				[options.idKey]: id,
				...(rawClusterUrl ? { cluster_url: rawClusterUrl } : {}),
				error: !id ? `Missing ${options.idKey}` : `Invalid ${options.idKey}`
			})
			continue
		}

		const validationError = options.validateItem(rawItem)
		if (validationError) {
			failed.push({
				[options.idKey]: id,
				...(rawClusterUrl ? { cluster_url: rawClusterUrl } : {}),
				error: validationError
			})
			continue
		}

		const requestedCluster = rawClusterUrl ?? clusterHeader
		const resolved = resolveSingleClusterTarget(requestedCluster, allClusters)
		const targetCluster = resolved.cluster

		if (!targetCluster) {
			failed.push({
				[options.idKey]: id,
				...(rawClusterUrl ? { cluster_url: rawClusterUrl } : {}),
				error: resolved.error || 'Cluster not found or unauthorized'
			})
			continue
		}

		const groupKey = targetCluster.clientPath || targetCluster.url
		const dedupKey = `${groupKey}::${id}`
		if (seenKeys.has(dedupKey)) {
			failed.push({
				[options.idKey]: id,
				...(targetCluster.clientPath ? { cluster_url: targetCluster.clientPath } : {}),
				error: `Duplicate ${options.idKey} in request`
			})
			continue
		}
		seenKeys.add(dedupKey)

		const existingGroup = clusterGroups.get(groupKey)
		if (existingGroup) {
			existingGroup.items.push(rawItem)
		} else {
			clusterGroups.set(groupKey, { cluster: targetCluster, items: [rawItem] })
		}
	}

	if (clusterGroups.size > 0) {
		const groups = Array.from(clusterGroups.values())
		const initialClusterHeader =
			groups.length === 1 ? groups[0]!.cluster.clientPath : clusterHeader
		const initialHeaders = await resolveEffectiveRequestHeaders(
			event,
			reqHeaders,
			initialClusterHeader
		)

		await Promise.all(
			groups.map((group) =>
				runWithConcurrency(group.items, BULK_CLUSTER_CONCURRENCY, async (item) => {
					const id = String(item[options.idKey]).trim()
					const itemClusterUrl = group.cluster.clientPath || undefined
					upstreamAttemptCount++
					try {
						const outcome = await options.executeItem({
							item,
							id,
							cluster: group.cluster,
							clusterHeader: group.cluster.clientPath || clusterHeader,
							initialHeaders
						})
						if (outcome.ok) {
							succeeded.push({
								[options.idKey]: id,
								...(itemClusterUrl ? { cluster_url: itemClusterUrl } : {})
							})
						} else {
							const errorMessage = outcome.error || options.defaultError
							if (outcome.unauthorized) {
								upstreamUnauthorizedCount++
								firstUnauthorizedError ??= errorMessage
							}
							failed.push({
								[options.idKey]: id,
								...(itemClusterUrl ? { cluster_url: itemClusterUrl } : {}),
								error: errorMessage
							})
						}
					} catch (error: any) {
						failed.push({
							[options.idKey]: id,
							...(itemClusterUrl ? { cluster_url: itemClusterUrl } : {}),
							error: error?.message || options.defaultError
						})
					}
				})
			)
		)
	}

	if (
		upstreamAttemptCount > 0 &&
		succeeded.length === 0 &&
		upstreamUnauthorizedCount === upstreamAttemptCount
	) {
		setResponseStatus(event, 401)
		return {
			status_code: 401,
			success: false,
			error: {
				title: 'Unauthorized',
				detail: firstUnauthorizedError || 'Authentication required'
			}
		}
	}

	setResponseStatus(event, 200)
	return {
		status_code: 200,
		success: true,
		data: {
			succeeded,
			failed
		}
	}
}

export async function forwardBulkClusterRequest(
	event: H3Event,
	ctx: {
		cluster: ICluster
		reqHeaders: Record<string, string>
		clusterHeader: string | null
		method: 'GET' | 'PUT' | 'PATCH' | 'DELETE'
		path: string
		body?: Record<string, any>
	}
) {
	return executeSingleClusterRequestWithAuthRetry(event, {
		item: ctx.cluster,
		reqHeaders: ctx.reqHeaders,
		clusterHeader: ctx.clusterHeader,
		execute: (target, headers) =>
			forwardToCluster(target, ctx.path, {
				method: ctx.method,
				headers,
				...(ctx.body !== undefined ? { body: ctx.body } : {})
			})
	})
}
