// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { parsePrimitiveJsonObjectEntries } from '@/composables/useUrlFilterSync'

export function normalizeAdmStatus(status?: number): number | undefined {
	return status === 0 || status === 1 ? status : undefined
}

export function normalizeStringArray<T extends string>(values?: readonly T[]): T[] | undefined {
	return values?.length ? [...values] : undefined
}

export function normalizeLabelsJson(raw?: string): string | undefined {
	const trimmed = raw?.trim()
	if (!trimmed) return undefined
	return parsePrimitiveJsonObjectEntries(trimmed).length > 0 ? trimmed : undefined
}

export function areStringArraysEqual(a?: readonly string[], b?: readonly string[]): boolean {
	if ((a?.length ?? 0) !== (b?.length ?? 0)) return false
	if (!a?.length || !b?.length) return true
	const sortedA = [...a].sort()
	const sortedB = [...b].sort()
	return sortedA.every((item, idx) => item === sortedB[idx])
}

export function areLabelsJsonEqual(a?: string, b?: string): boolean {
	const normalizedA = normalizeLabelsJson(a)
	const normalizedB = normalizeLabelsJson(b)
	if (normalizedA === normalizedB) return true
	if (!normalizedA || !normalizedB) return false

	const entriesA = parsePrimitiveJsonObjectEntries(normalizedA)
	const entriesB = parsePrimitiveJsonObjectEntries(normalizedB)
	if (entriesA.length !== entriesB.length) return false

	const sortedA = [...entriesA].sort(([ka], [kb]) => (ka < kb ? -1 : ka > kb ? 1 : 0))
	const sortedB = [...entriesB].sort(([ka], [kb]) => (ka < kb ? -1 : ka > kb ? 1 : 0))
	return sortedA.every(
		([key, value], idx) => key === sortedB[idx]?.[0] && value === sortedB[idx]?.[1]
	)
}

export interface SidebarFilterCountInput {
	monitored_by?: string
	adm_status?: number
	states?: readonly string[]
	types?: readonly string[]
	host_ids?: readonly string[]
	endpoint_ids?: readonly string[]
	listener_ids?: readonly string[]
	template_ids?: readonly string[]
	labels?: string
}

type SidebarFilterKey = keyof SidebarFilterCountInput

const SIDEBAR_FILTER_ACTIVE_CHECKERS: {
	[K in SidebarFilterKey]: (value: SidebarFilterCountInput[K]) => boolean
} = {
	monitored_by: (value) => Boolean(value?.trim()),
	adm_status: (value) => normalizeAdmStatus(value) !== undefined,
	states: (value) => (value?.length ?? 0) > 0,
	types: (value) => (value?.length ?? 0) > 0,
	host_ids: (value) => (value?.length ?? 0) > 0,
	endpoint_ids: (value) => (value?.length ?? 0) > 0,
	listener_ids: (value) => (value?.length ?? 0) > 0,
	template_ids: (value) => (value?.length ?? 0) > 0,
	labels: (value) => Boolean(normalizeLabelsJson(value))
}

const SIDEBAR_FILTER_KEYS = Object.keys(SIDEBAR_FILTER_ACTIVE_CHECKERS) as SidebarFilterKey[]

export function countActiveSidebarFilters<T extends Partial<SidebarFilterCountInput>>(
	filters: T & Record<Exclude<keyof T, SidebarFilterKey>, never>
): number {
	let count = 0
	for (const key of SIDEBAR_FILTER_KEYS) {
		const checker = SIDEBAR_FILTER_ACTIVE_CHECKERS[key] as (value: unknown) => boolean
		if (checker(filters[key])) {
			count++
		}
	}
	return count
}
