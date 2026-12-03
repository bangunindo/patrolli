// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { nextTick, watch } from 'vue'
import { useRoute, useRouter, type LocationQuery, type LocationQueryValue } from 'vue-router'

export type FilterFieldSchema =
	| { type: 'string' }
	| { type: 'json-object' }
	| { type: 'number'; allowed?: readonly number[] }
	| { type: 'string[]'; allowed?: readonly string[] }

export type FilterSchemaMap = Record<string, FilterFieldSchema>

export type InferFilterValues<S extends FilterSchemaMap> = {
	[K in keyof S]: S[K] extends { type: 'string' | 'json-object' }
		? string | undefined
		: S[K] extends { type: 'number' }
			? number | undefined
			: S[K] extends { type: 'string[]' }
				? string[] | undefined
				: never
}

export type SortDirection = 'asc' | 'desc'

export interface UrlFilterSyncState<S extends FilterSchemaMap> {
	filters: Partial<InferFilterValues<S>>
	page?: number
	limit?: number
	order_by?: string
	order_dir?: SortDirection
}

export interface ParsedUrlFilterState<S extends FilterSchemaMap> {
	filters: InferFilterValues<S>
	page: number
	limit: number
	order_by: string | undefined
	order_dir: SortDirection | undefined
}

export interface UrlFilterSyncOptions {
	defaultLimit?: number
	allowedLimits?: readonly number[]
	allowedSortKeys?: readonly string[]
	enablePagination?: boolean
	enableSort?: boolean
}

const DEFAULT_LIMIT = 10
const DEFAULT_ALLOWED_LIMITS = [10, 25, 50, 100] as const

function extractFirstQueryString(
	raw: LocationQueryValue | LocationQueryValue[] | undefined
): string | undefined {
	if (raw === undefined || raw === null) return undefined
	if (Array.isArray(raw)) {
		const first = raw.find(
			(item): item is string => typeof item === 'string' && item.trim() !== ''
		)
		return first?.trim()
	}
	const trimmed = String(raw).trim()
	return trimmed !== '' ? trimmed : undefined
}

export function parsePrimitiveJsonObjectEntries(raw?: string): Array<[string, string]> {
	const str = raw?.trim()
	if (!str) return []
	try {
		const parsed = JSON.parse(str)
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
		const entries: Array<[string, string]> = []
		for (const [key, value] of Object.entries(parsed)) {
			const trimmedKey = key.trim()
			if (!trimmedKey) continue
			if (
				typeof value === 'string' ||
				typeof value === 'number' ||
				typeof value === 'boolean'
			) {
				entries.push([trimmedKey, String(value)])
			}
		}
		return entries
	} catch {
		return []
	}
}

function parseJsonObjectQuery(
	raw: LocationQueryValue | LocationQueryValue[] | undefined
): string | undefined {
	const str = extractFirstQueryString(raw)
	if (!str) return undefined
	const entries = parsePrimitiveJsonObjectEntries(str)
	if (entries.length === 0) return undefined
	return JSON.stringify(Object.fromEntries(entries))
}

function parseNumberQuery(
	raw: LocationQueryValue | LocationQueryValue[] | undefined,
	allowed?: readonly number[]
): number | undefined {
	const str = extractFirstQueryString(raw)
	if (!str || !/^-?\d+$/.test(str)) return undefined
	const num = Number(str)
	if (!Number.isSafeInteger(num)) return undefined
	if (allowed && !allowed.includes(num)) return undefined
	return num
}

function parseStringArrayQuery(
	raw: LocationQueryValue | LocationQueryValue[] | undefined,
	allowed?: readonly string[]
): string[] | undefined {
	if (raw === undefined || raw === null) return undefined
	const parts = (Array.isArray(raw) ? raw : [raw])
		.filter((item): item is string => typeof item === 'string')
		.flatMap((item) => item.split(','))
		.map((item) => item.trim())
		.filter((item) => item !== '')

	const filtered = allowed ? parts.filter((item) => allowed.includes(item)) : parts
	const unique = Array.from(new Set(filtered))
	return unique.length > 0 ? unique : undefined
}

function normalizeQueryForComparison(query: LocationQuery): string {
	const entries = Object.entries(query)
		.filter(([, value]) => value !== undefined && value !== null && value !== '')
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, value]) => {
			const encodedKey = encodeURIComponent(key)
			if (Array.isArray(value)) {
				return `${encodedKey}=${value.map((v) => encodeURIComponent(String(v ?? ''))).join(',')}`
			}
			return `${encodedKey}=${encodeURIComponent(String(value))}`
		})
	return entries.join('&')
}

export function useUrlFilterSync<S extends FilterSchemaMap>(
	schema: S,
	options: UrlFilterSyncOptions = {}
) {
	const route = useRoute()
	const router = useRouter()

	const defaultLimit = options.defaultLimit ?? DEFAULT_LIMIT
	const allowedLimits = options.allowedLimits ?? DEFAULT_ALLOWED_LIMITS
	const allowedSortKeys = options.allowedSortKeys
	const enablePagination = options.enablePagination ?? true
	const enableSort = options.enableSort ?? true

	const managedKeys = new Set<string>(Object.keys(schema))
	if (enablePagination) {
		managedKeys.add('page')
		managedKeys.add('limit')
	}
	if (enableSort) {
		managedKeys.add('order_by')
		managedKeys.add('order_dir')
	}

	const pendingWrites: Array<{ signature: string }> = []

	const getQuery = (): LocationQuery => route?.query ?? {}

	const getManagedSignature = (query: LocationQuery): string => {
		const subset: LocationQuery = {}
		for (const key of managedKeys) {
			if (query[key] !== undefined) {
				subset[key] = query[key]
			}
		}
		return normalizeQueryForComparison(subset)
	}

	const readFromRoute = (): ParsedUrlFilterState<S> => {
		const currentQuery = getQuery()
		const filters = {} as Record<string, any>

		for (const [key, field] of Object.entries(schema)) {
			const raw = currentQuery[key]
			if (field.type === 'string') {
				filters[key] = extractFirstQueryString(raw)
			} else if (field.type === 'json-object') {
				filters[key] = parseJsonObjectQuery(raw)
			} else if (field.type === 'number') {
				filters[key] = parseNumberQuery(raw, field.allowed)
			} else if (field.type === 'string[]') {
				filters[key] = parseStringArrayQuery(raw, field.allowed)
			}
		}

		let page = 1
		let limit = defaultLimit
		if (enablePagination) {
			const parsedPage = parseNumberQuery(currentQuery.page)
			if (parsedPage !== undefined && parsedPage >= 1) {
				page = parsedPage
			}
			const parsedLimit = parseNumberQuery(currentQuery.limit, allowedLimits)
			if (parsedLimit !== undefined) {
				limit = parsedLimit
			}
		}

		let order_by: string | undefined
		let order_dir: SortDirection | undefined
		if (enableSort) {
			const rawOrderBy = extractFirstQueryString(currentQuery.order_by)
			const rawOrderDir = extractFirstQueryString(currentQuery.order_dir)
			const isValidKey =
				rawOrderBy !== undefined &&
				(!allowedSortKeys || allowedSortKeys.includes(rawOrderBy))
			const isValidDir = rawOrderDir === 'asc' || rawOrderDir === 'desc'
			if (isValidKey && isValidDir) {
				order_by = rawOrderBy
				order_dir = rawOrderDir
			}
		}

		return {
			filters: filters as InferFilterValues<S>,
			page,
			limit,
			order_by,
			order_dir
		}
	}

	const syncToRoute = async (state: UrlFilterSyncState<S>): Promise<void> => {
		if (!router || !route) return
		const currentQuery = getQuery()
		const nextQuery: LocationQuery = {}

		for (const [key, value] of Object.entries(currentQuery)) {
			if (!managedKeys.has(key) && value !== undefined) {
				nextQuery[key] = value
			}
		}

		for (const [key, field] of Object.entries(schema)) {
			const value = (state.filters as Record<string, any>)[key]
			if (field.type === 'string') {
				const trimmed = typeof value === 'string' ? value.trim() : ''
				if (trimmed) nextQuery[key] = trimmed
			} else if (field.type === 'json-object') {
				const normalized =
					typeof value === 'string' ? parseJsonObjectQuery(value) : undefined
				if (normalized) nextQuery[key] = normalized
			} else if (field.type === 'number') {
				if (
					typeof value === 'number' &&
					Number.isFinite(value) &&
					(!field.allowed || field.allowed.includes(value))
				) {
					nextQuery[key] = String(value)
				}
			} else if (field.type === 'string[]') {
				if (Array.isArray(value) && value.length > 0) {
					const unique = Array.from(
						new Set(
							value
								.map((item) => String(item).trim())
								.filter(
									(item) =>
										item !== '' &&
										(!field.allowed || field.allowed.includes(item))
								)
						)
					)
					if (unique.length > 0) {
						nextQuery[key] = unique.join(',')
					}
				}
			}
		}

		if (enablePagination) {
			if (state.page !== undefined && Number.isSafeInteger(state.page) && state.page > 1) {
				nextQuery.page = String(state.page)
			}
			if (
				state.limit !== undefined &&
				state.limit !== defaultLimit &&
				allowedLimits.includes(state.limit)
			) {
				nextQuery.limit = String(state.limit)
			}
		}

		if (enableSort) {
			const isValidKey =
				typeof state.order_by === 'string' &&
				state.order_by.trim() !== '' &&
				(!allowedSortKeys || allowedSortKeys.includes(state.order_by))
			const isValidDir = state.order_dir === 'asc' || state.order_dir === 'desc'
			if (isValidKey && isValidDir) {
				nextQuery.order_by = state.order_by!
				nextQuery.order_dir = state.order_dir!
			}
		}

		const currentFull = normalizeQueryForComparison(currentQuery)
		const nextFull = normalizeQueryForComparison(nextQuery)
		if (currentFull === nextFull) return

		const nextSignature = getManagedSignature(nextQuery)
		const pendingEntry = { signature: nextSignature }
		pendingWrites.push(pendingEntry)
		const removePendingEntry = () => {
			const idx = pendingWrites.indexOf(pendingEntry)
			if (idx !== -1) pendingWrites.splice(idx, 1)
		}
		try {
			const failure = await router.replace({ query: nextQuery })
			if (failure) {
				removePendingEntry()
			} else {
				void nextTick().then(removePendingEntry)
			}
		} catch {
			removePendingEntry()
		}
	}

	const watchExternalRouteChange = (
		onExternalChange: (parsed: ParsedUrlFilterState<S>) => void
	) => {
		return watch(
			() => getManagedSignature(getQuery()),
			(newSignature) => {
				const matchedIndex = pendingWrites.findIndex(
					(entry) => entry.signature === newSignature
				)
				if (matchedIndex !== -1) {
					pendingWrites.splice(0, matchedIndex + 1)
					return
				}
				pendingWrites.length = 0
				onExternalChange(readFromRoute())
			}
		)
	}

	return {
		readFromRoute,
		syncToRoute,
		watchExternalRouteChange
	}
}
