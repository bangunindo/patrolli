// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { extractApiErrorMessage } from '@/app/helpers/api-error.helper'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { BULK_BATCH_SIZE } from '@@/shared/constants/bulk.constant'
import type { IBaseResponse } from '@@/shared/types/api.type'

export interface IBulkEntityActionResult<T> {
	succeeded: T[]
	failed: Array<{ item: T; error: string }>
}

export interface IBulkEntityActionProgress {
	processed: number
	total: number
}

export function createClusterEntityMatcher<T>(
	list: T[],
	getId: (item: T) => string,
	getClusterUrl: (item: T) => string | undefined
) {
	const keys = new Set(
		list.map((item) => makeClusterCompositeKey(getId(item), getClusterUrl(item)))
	)
	const unscopedIds = new Set(list.filter((item) => !getClusterUrl(item)).map(getId))
	return (item: T) =>
		keys.has(makeClusterCompositeKey(getId(item), getClusterUrl(item))) ||
		unscopedIds.has(getId(item))
}

export async function fetchAllMatchingEntities<T>(options: {
	batchSize?: number
	defaultError: string
	getId: (item: T) => string
	getClusterUrl: (item: T) => string | undefined
	fetchPage: (
		offset: number,
		limit: number
	) => Promise<{
		success?: boolean
		items: T[]
		total: number
		error?: string
	}>
}): Promise<T[]> {
	const batchSize = options.batchSize ?? 200
	const byId = new Map<string, T>()
	let offset = 0
	let hasMore = true

	while (hasMore) {
		let pageResult: {
			success?: boolean
			items: T[]
			total: number
			error?: string
		}
		try {
			pageResult = await options.fetchPage(offset, batchSize)
		} catch (err) {
			throw new Error(extractApiErrorMessage(err, options.defaultError))
		}

		if (!pageResult.success) {
			throw new Error(pageResult.error || options.defaultError)
		}

		const prevSize = byId.size
		const batch = pageResult.items ?? []
		batch.forEach((item) => {
			byId.set(
				makeClusterCompositeKey(options.getId(item), options.getClusterUrl(item)),
				item
			)
		})

		if (batch.length === 0 || byId.size === prevSize || byId.size >= pageResult.total) {
			hasMore = false
		} else {
			offset += Math.min(batch.length, batchSize)
		}
	}

	return Array.from(byId.values())
}

export async function runBulkEntityBatches<T, TIdKey extends string>(options: {
	targetItems: T[]
	idKey: TIdKey
	getId: (item: T) => string
	getClusterUrl: (item: T) => string | undefined
	defaultError: string
	executeBatch: (batch: T[]) => Promise<
		| (IBaseResponse & {
				data?: {
					succeeded?: Array<Record<string, any>>
					failed?: Array<Record<string, any>>
				}
		  })
		| undefined
	>
	onProgress?: (progress: IBulkEntityActionProgress) => void
}): Promise<IBulkEntityActionResult<T>> {
	const succeeded: T[] = []
	const failed: Array<{ item: T; error: string }> = []
	const total = options.targetItems.length
	let processed = 0

	for (let offset = 0; offset < total; offset += BULK_BATCH_SIZE) {
		const batch = options.targetItems.slice(offset, offset + BULK_BATCH_SIZE)
		const byCompositeKey = new Map(
			batch.map((item) => [
				makeClusterCompositeKey(options.getId(item), options.getClusterUrl(item)),
				item
			])
		)
		const byUniqueId = new Map<string, T | null>()
		for (const item of batch) {
			const id = options.getId(item)
			byUniqueId.set(id, byUniqueId.has(id) ? null : item)
		}
		const resolveBatchItem = (id: string, clusterUrl?: string) =>
			byCompositeKey.get(makeClusterCompositeKey(id, clusterUrl)) ??
			byUniqueId.get(id) ??
			undefined

		try {
			const response = await options.executeBatch(batch)
			if (!response?.success || !response.data) {
				throw new Error(
					response?.error?.detail || response?.error?.title || options.defaultError
				)
			}

			const accounted = new Set<T>()

			for (const entry of response.data.succeeded ?? []) {
				const item = resolveBatchItem(String(entry[options.idKey] ?? ''), entry.cluster_url)
				if (item) {
					accounted.add(item)
					succeeded.push(item)
				}
			}

			for (const entry of response.data.failed ?? []) {
				const item = resolveBatchItem(String(entry[options.idKey] ?? ''), entry.cluster_url)
				if (item) {
					accounted.add(item)
					failed.push({ item, error: entry.error || options.defaultError })
				}
			}

			for (const item of batch) {
				if (!accounted.has(item)) {
					failed.push({ item, error: options.defaultError })
				}
			}

			processed += batch.length
			options.onProgress?.({ processed, total })
		} catch (err: any) {
			const message = extractApiErrorMessage(err, options.defaultError)
			for (const remainingItem of options.targetItems.slice(offset)) {
				failed.push({ item: remainingItem, error: message })
			}
			break
		}
	}

	return { succeeded, failed }
}
