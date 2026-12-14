// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, type WritableComputedRef } from 'vue'

export interface ArrayFilterModelOptions<T extends string> {
	onChange?: (next: T[] | undefined, prev: T[] | undefined) => void
}

function areArraysEqual<T>(a?: readonly T[], b?: readonly T[]): boolean {
	if (a?.length !== b?.length) return false
	if (!a || !b) return true
	return a.every((item, idx) => item === b[idx])
}

export function useFilterModel<F extends Record<string, any>>(filter: F, onFilter?: () => void) {
	const statusModel = (
		key: keyof F = 'adm_status' as keyof F
	): WritableComputedRef<number | ''> =>
		computed<number | ''>({
			get: () => {
				const current = filter[key]
				return current === 0 || current === 1 ? current : ''
			},
			set: (value) => {
				const normalized = value === 0 || value === 1 ? value : undefined
				if (filter[key] === normalized) return
				;(filter as Record<string, any>)[key as string] = normalized
				onFilter?.()
			}
		})

	const stringModel = (key: keyof F): WritableComputedRef<string> =>
		computed<string>({
			get: () => (typeof filter[key] === 'string' ? filter[key] : ''),
			set: (value) => {
				const normalized = value?.trim() || undefined
				if (filter[key] === normalized) return
				;(filter as Record<string, any>)[key as string] = normalized
				onFilter?.()
			}
		})

	const optionalStringModel = (key: keyof F): WritableComputedRef<string | undefined> =>
		computed<string | undefined>({
			get: () => (typeof filter[key] === 'string' ? filter[key] : undefined),
			set: (value) => {
				const normalized = value?.trim() || undefined
				if (filter[key] === normalized) return
				;(filter as Record<string, any>)[key as string] = normalized
				onFilter?.()
			}
		})

	const arrayModel = <T extends string = string>(
		key: keyof F,
		options?: ArrayFilterModelOptions<T>
	): WritableComputedRef<T[]> =>
		computed<T[]>({
			get: () => (Array.isArray(filter[key]) ? [...filter[key]] : []),
			set: (value) => {
				const normalized =
					Array.isArray(value) && value.length > 0 ? ([...value] as T[]) : undefined
				const prev = filter[key] as T[] | undefined
				if (areArraysEqual(prev, normalized)) return
				;(filter as Record<string, any>)[key as string] = normalized
				options?.onChange?.(normalized, prev)
				onFilter?.()
			}
		})

	return {
		statusModel,
		stringModel,
		optionalStringModel,
		arrayModel
	}
}
