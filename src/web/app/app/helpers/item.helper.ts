// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { ItemCategory } from '@@/shared/types/item.type'
import type { ItemRetry } from '@@/shared/generated/patrolliAPI.schemas.type'

export const EXCLUDED_RESOLVED_KEYS = new Set([
	'resolved_config',
	'resolved_config_embed',
	'resolved_labels'
])

export function formatItemRetry(retry?: Partial<ItemRetry> | null): string {
	if (!retry || typeof retry !== 'object') return '-'

	const parts: string[] = []

	if (typeof retry.max_retries === 'number') {
		if (retry.max_retries === 0) {
			parts.push('No retries')
		} else {
			parts.push(`${retry.max_retries} ${retry.max_retries === 1 ? 'retry' : 'retries'}`)
		}
	}

	if (typeof retry.initial_interval === 'number') {
		parts.push(`${retry.initial_interval}ms initial`)
	}

	if (typeof retry.max_interval === 'number' && retry.max_interval > 0) {
		parts.push(`max ${retry.max_interval}ms`)
	}

	if (typeof retry.multiplier === 'number') {
		parts.push(`${retry.multiplier}x`)
	}

	if (typeof retry.jitter === 'number' && retry.jitter > 0) {
		parts.push(`jitter ${retry.jitter}`)
	}

	if (typeof retry.clamp_to_schedule === 'boolean') {
		parts.push(`clamp: ${retry.clamp_to_schedule ? 'Yes' : 'No'}`)
	}

	return parts.length > 0 ? parts.join(', ') : '-'
}

export function getItemCategory(
	item:
		| { host_id?: string | null; template_item_id?: string | null; template_id?: string | null }
		| null
		| undefined,
	mode: string,
	isTemplateContext: boolean = false
): ItemCategory {
	if (mode === 'ADD') {
		return isTemplateContext ? ItemCategory.TEMPLATE_ROOT : ItemCategory.HOST_ONLY
	}

	const hasHost = Boolean(item?.host_id)
	const isInheritedOrApplied = Boolean(item?.template_item_id || item?.template_id)

	if (hasHost) {
		return isInheritedOrApplied ? ItemCategory.APPLIED_TEMPLATE : ItemCategory.HOST_ONLY
	} else {
		return isInheritedOrApplied ? ItemCategory.TEMPLATE_INHERITED : ItemCategory.TEMPLATE_ROOT
	}
}
