// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type {
	FieldDescriptor,
	PrimitiveScalarType,
	UiHint
} from '@@/shared/types/dynamic-form.type'
import { safeClone } from './path-helper'

export function isCompatiblePrimitiveUnionValue(
	val: unknown,
	allowedTypes?: PrimitiveScalarType[]
): boolean {
	const types: PrimitiveScalarType[] =
		allowedTypes && allowedTypes.length > 0 ? allowedTypes : ['string', 'number', 'null']

	return (
		(val === null && types.includes('null')) ||
		(typeof val === 'string' && types.includes('string')) ||
		(typeof val === 'number' && Number.isFinite(val) && types.includes('number')) ||
		(typeof val === 'boolean' && types.includes('boolean'))
	)
}

function resolveFieldDefaultValue(field: FieldDescriptor): unknown {
	if (field.hints?.defaultValue !== undefined) {
		return safeClone(field.hints.defaultValue)
	}
	if (field.defaultValue !== undefined) {
		return safeClone(field.defaultValue)
	}
	if (field.zodType === 'array') {
		return []
	}
	if (field.zodType === 'boolean') {
		return false
	}
	if (field.zodType === 'object' && field.children) {
		return buildDefaultObjectFromFields(field.children)
	}
	return undefined
}

export function buildDefaultObjectFromFields(fields: FieldDescriptor[]): Record<string, any> {
	const obj: Record<string, any> = {}
	for (const field of fields) {
		const def = resolveFieldDefaultValue(field)
		if (def !== undefined) {
			obj[field.name] = def
		}
	}
	return obj
}

function fallbackPrimitiveUnionDefault(field: FieldDescriptor): unknown {
	const explicit = field.hints?.defaultValue ?? field.defaultValue
	if (explicit !== undefined) {
		return safeClone(explicit)
	}
	const first = field.primitiveUnionTypes?.[0]
	if (first === 'string') return ''
	if (first === 'number') return 0
	if (first === 'boolean') return false
	if (first === 'null') return null
	return undefined
}

export function buildUnionBranchInitialValue(params: {
	descriptor: FieldDescriptor
	branchKey: string
	hint?: UiHint
	prevValue?: unknown
}): Record<string, any> {
	const { descriptor, branchKey, hint, prevValue } = params
	const fields = descriptor.unionBranches?.[branchKey] || []
	const branchDefault = hint?.branchDefaults?.[branchKey]
	const discriminatorKey = hint?.discriminatorField || descriptor.unionDiscriminator || 'type'

	if (descriptor.unionTagMode === 'external') {
		if (branchDefault !== undefined) {
			return { [branchKey]: safeClone(branchDefault) }
		}
		const isPrimitiveBranch =
			fields.length === 1 &&
			fields[0].name === branchKey &&
			fields[0].widget !== 'custom' &&
			!fields[0].children?.length
		return { [branchKey]: isPrimitiveBranch ? '' : {} }
	}

	const configField = fields.find((f) => f.name === 'config')
	if (configField) {
		const nextConfig = branchDefault !== undefined ? safeClone(branchDefault) : {}
		return {
			[discriminatorKey]: branchKey,
			config: nextConfig
		}
	}

	const nextObj: Record<string, any> = {
		[discriminatorKey]: branchKey
	}
	const prevObj =
		prevValue && typeof prevValue === 'object' && !Array.isArray(prevValue)
			? (prevValue as Record<string, any>)
			: null
	const preserveKeys = descriptor.unionPreserveKeys || []

	for (const field of fields) {
		if (preserveKeys.includes(field.name) && prevObj && prevObj[field.name] !== undefined) {
			nextObj[field.name] = safeClone(prevObj[field.name])
		} else if (
			prevObj &&
			field.name in prevObj &&
			prevObj[field.name] !== undefined &&
			(field.widget === 'text' || field.widget === 'primitive-union')
		) {
			if (field.widget === 'text') {
				nextObj[field.name] =
					typeof prevObj[field.name] === 'string'
						? prevObj[field.name]
						: (field.hints?.defaultValue ?? field.defaultValue ?? '')
			} else if (
				isCompatiblePrimitiveUnionValue(prevObj[field.name], field.primitiveUnionTypes)
			) {
				nextObj[field.name] = safeClone(prevObj[field.name])
			} else {
				const fallback = fallbackPrimitiveUnionDefault(field)
				if (fallback !== undefined) {
					nextObj[field.name] = fallback
				}
			}
		} else {
			const defaultVal = resolveFieldDefaultValue(field)
			if (defaultVal !== undefined) {
				nextObj[field.name] = defaultVal
			}
		}
	}

	return nextObj
}
