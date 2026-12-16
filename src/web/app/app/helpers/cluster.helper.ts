// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export interface IClusterCandidate {
	name?: string | null
	alias?: string | null
	label?: string | null
	value?: string | null
}

export type RawClusterParam = string | (string | null)[] | null | undefined

export function normalizeClusterParam(value?: RawClusterParam): string | undefined {
	if (value === undefined || value === null) return undefined
	if (Array.isArray(value)) {
		const first = value.find(
			(item): item is string => typeof item === 'string' && item.trim() !== ''
		)
		return first?.trim()
	}
	if (typeof value !== 'string') return undefined
	const trimmed = value.trim()
	return trimmed || undefined
}

export function findClusterInList<T extends IClusterCandidate>(
	rawCluster: RawClusterParam,
	availableClusters: ReadonlyArray<T>
): T | undefined {
	const normalized = normalizeClusterParam(rawCluster)
	if (!normalized) return undefined
	const cleanKey = normalized.replace(/^\//, '')
	return availableClusters.find(
		(c) =>
			c.name === normalized ||
			c.name === cleanKey ||
			c.alias === normalized ||
			c.alias === cleanKey ||
			c.label === normalized ||
			c.label === cleanKey ||
			c.value === normalized ||
			c.value === cleanKey
	)
}

export function resolveClusterFromList(
	rawCluster: RawClusterParam,
	availableClusters: ReadonlyArray<IClusterCandidate>
): string | null {
	return findClusterInList(rawCluster, availableClusters)?.value ?? null
}

const PIPELINE_BUILDER_PATH_RE = /^\/pipeline\/[^/]+\/builder(\/|$)/

export function isPipelineBuilderPath(path: string): boolean {
	return PIPELINE_BUILDER_PATH_RE.test(path)
}

export function isClusterSelectionLocked(
	availableClusters: ReadonlyArray<IClusterCandidate>,
	readonly?: boolean
): boolean {
	return Boolean(readonly) || availableClusters.length <= 1
}

export function getClusterListSignature(
	availableClusters: ReadonlyArray<IClusterCandidate>
): string {
	return availableClusters.map((c) => c.value ?? '').join(',')
}

export function resolveRecordCluster(
	record?: {
		cluster_url?: string | null
		cluster_name?: string | null
		clusters?: string[] | null
	} | null
): string | undefined {
	return record?.cluster_url || record?.cluster_name || record?.clusters?.[0] || undefined
}

export function resolveValidCluster(
	activeClusterUrl: string | null | undefined,
	availableClusters: ReadonlyArray<IClusterCandidate>
): string | null {
	if (availableClusters.length === 0) return null
	const resolvedActive = resolveClusterFromList(activeClusterUrl, availableClusters)
	if (resolvedActive) return resolvedActive
	return availableClusters.find((c) => Boolean(c?.value))?.value ?? null
}

export function resolvePipelineBuilderCluster(options: {
	queryCluster?: RawClusterParam
	fallbackClusterUrl?: string | null
	activeClusterUrl?: string | null
	availableClusters: ReadonlyArray<IClusterCandidate>
	readonly?: boolean
}): string | null {
	const { queryCluster, fallbackClusterUrl, activeClusterUrl, availableClusters, readonly } =
		options
	if (availableClusters.length === 0) return null

	const isLocked = isClusterSelectionLocked(availableClusters, readonly)
	if (!isLocked) {
		const resolvedQuery = resolveClusterFromList(queryCluster, availableClusters)
		if (resolvedQuery) return resolvedQuery

		const resolvedFallback = resolveClusterFromList(fallbackClusterUrl, availableClusters)
		if (resolvedFallback) return resolvedFallback
	}

	return resolveValidCluster(activeClusterUrl, availableClusters)
}

export function makeClusterCompositeKey(id: string, clusterUrl?: string | null): string {
	return `${clusterUrl ?? ''}::${id}`
}

export function parseClusterCompositeKey(key: string): { clusterUrl?: string; id: string } {
	const sepIdx = key.indexOf('::')
	if (sepIdx === -1) {
		return { id: key }
	}
	const clusterUrl = key.slice(0, sepIdx) || undefined
	const id = key.slice(sepIdx + 2)
	return { clusterUrl, id }
}
