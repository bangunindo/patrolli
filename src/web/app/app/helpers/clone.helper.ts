// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { FormMode } from '@@/shared/types/app.type'
import type { UiHint } from '@@/shared/types/dynamic-form.type'
import { resolveHintForPath, safeClone } from '@/app/services/forms/path-helper'
import { isSensitiveSetObject } from '@/app/services/forms/sensitive.utils'

export const CLONE_NAME_SUFFIX = ' - CLONE'

export function isCreateLikeMode(mode: FormMode): boolean {
	return mode === FormMode.ADD || mode === FormMode.CLONE
}

export function isEditOrCloneMode(mode: FormMode): boolean {
	return mode === FormMode.UPDATE || mode === FormMode.CLONE
}

export function getFormTitle(mode: FormMode, entity: string): string {
	if (mode === FormMode.ADD) return `Create ${entity}`
	if (mode === FormMode.CLONE) return `Clone ${entity}`
	return `Edit ${entity}`
}

export function appendCloneSuffix(name?: string | null): string {
	const trimmed = (name ?? '').trim()
	if (!trimmed) return ''
	return `${trimmed}${CLONE_NAME_SUFFIX}`
}

function stripSensitiveRecursive(
	value: unknown,
	pathParts: string[],
	hints?: Record<string, UiHint>,
	rootData?: Record<string, unknown>
): unknown {
	if (value === null || value === undefined) return value

	if (isSensitiveSetObject(value)) {
		return ''
	}

	if (hints && pathParts.length > 0 && typeof value === 'string') {
		const hint = resolveHintForPath(pathParts.join('.'), hints, rootData)
		if (hint?.sensitive || hint?.widget === 'password') {
			return ''
		}
	}

	if (Array.isArray(value)) {
		return value.map((item, idx) =>
			stripSensitiveRecursive(item, [...pathParts, String(idx)], hints, rootData)
		)
	}

	if (typeof value === 'object') {
		const record = value as Record<string, unknown>
		const result: Record<string, unknown> = {}
		for (const [key, val] of Object.entries(record)) {
			result[key] = stripSensitiveRecursive(val, [...pathParts, key], hints, rootData)
		}
		return result
	}

	return value
}

function buildRootData(pathParts: string[], value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null) return undefined
	if (pathParts.length === 0) return value as Record<string, unknown>
	return pathParts.reduceRight<Record<string, unknown>>(
		(acc, key) => ({ [key]: acc }),
		value as Record<string, unknown>
	)
}

export function stripSensitiveValues<T>(
	input: T,
	hints?: Record<string, UiHint>,
	rootPath: string = 'config'
): T {
	if (input === null || input === undefined) return input
	const cloned = safeClone(input)
	const initialPath = rootPath ? rootPath.split('.').filter(Boolean) : []
	const rootData = buildRootData(initialPath, cloned)
	return stripSensitiveRecursive(cloned, initialPath, hints, rootData) as T
}
