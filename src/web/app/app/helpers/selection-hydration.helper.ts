// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export async function hydrateMissingByList<T>(options: {
	items: T[]
	selectedIds?: string[]
	getId: (item: T) => string
	fetchMissing: (missingIds: string[]) => Promise<T[] | null | undefined>
	maxIds?: number
	isStale?: () => boolean
}): Promise<T[]> {
	const result = [...options.items]
	const existingIds = new Set(result.map(options.getId))
	const maxIds = Math.max(0, options.maxIds ?? 50)
	const missingIds = Array.from(
		new Set((options.selectedIds ?? []).filter((id) => id && !existingIds.has(id)))
	).slice(0, maxIds)
	if (missingIds.length === 0) return result

	let fetched: T[] | null | undefined
	try {
		fetched = await options.fetchMissing(missingIds)
	} catch {
		return result
	}
	if (options.isStale?.() || !fetched?.length) return result

	const prepended: T[] = []
	for (const item of fetched) {
		const id = options.getId(item)
		if (!existingIds.has(id)) {
			existingIds.add(id)
			prepended.push(item)
		}
	}

	return [...prepended, ...result]
}

export async function hydrateMissingById<T>(options: {
	items: T[]
	selectedIds?: string[]
	getId: (item: T) => string
	fetchById: (id: string) => Promise<T | null | undefined>
	batchSize?: number
	maxIds?: number
	isStale?: () => boolean
}): Promise<T[]> {
	const result = [...options.items]
	const existingIds = new Set(result.map(options.getId))
	const maxIds = Math.max(0, options.maxIds ?? 20)
	const missingIds = Array.from(
		new Set((options.selectedIds ?? []).filter((id) => id && !existingIds.has(id)))
	).slice(0, maxIds)
	if (missingIds.length === 0) return result

	const batchSize = Math.max(1, options.batchSize ?? 5)
	const prepended: T[] = []
	for (let i = 0; i < missingIds.length; i += batchSize) {
		const batch = missingIds.slice(i, i + batchSize)
		const settled = await Promise.allSettled(batch.map((id) => options.fetchById(id)))
		if (options.isStale?.()) return result

		for (const res of settled) {
			if (res.status === 'fulfilled' && res.value) {
				const id = options.getId(res.value)
				if (!existingIds.has(id)) {
					existingIds.add(id)
					prepended.push(res.value)
				}
			}
		}
	}

	return [...prepended, ...result]
}
