// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { ItemCategory, type IExecuteNowResult } from '@@/shared/types/item.type'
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
	if (mode === 'ADD' || mode === 'CLONE') {
		return isTemplateContext ? ItemCategory.TEMPLATE_ROOT : ItemCategory.HOST_ONLY
	}

	const hasHost = Boolean(item?.host_id)

	if (hasHost) {
		return item?.template_item_id || item?.template_id
			? ItemCategory.APPLIED_TEMPLATE
			: ItemCategory.HOST_ONLY
	} else {
		return item?.template_item_id ? ItemCategory.TEMPLATE_INHERITED : ItemCategory.TEMPLATE_ROOT
	}
}

export function isItemActive(
	item: { resolved_adm_status?: number | null; adm_status?: number | null } | null | undefined
): boolean {
	return Number(item?.resolved_adm_status ?? item?.adm_status) === 1
}

export function getItemExecuteDisabledReason(
	item:
		| {
				resolved_adm_status?: number | null
				adm_status?: number | null
				type?: string | null
		  }
		| null
		| undefined
): string | null {
	if (!item) return 'Item data is not available.'

	const status = item.resolved_adm_status ?? item.adm_status
	if (status !== undefined && status !== null && Number(status) !== 1) {
		return 'Inactive items cannot be executed manually.'
	}

	if (
		String(item.type ?? '')
			.toLowerCase()
			.includes('listener')
	) {
		return 'Listener items are push/event-driven and cannot be executed manually.'
	}

	return null
}

export function mapExecuteNowError(error: any): IExecuteNowResult {
	const status = typeof error?.status === 'number' ? error.status : error?.data?.status_code
	const errPayload = error?.data?.error
	const backendTitle: string | undefined = errPayload?.title
	const backendDetail: string | undefined = errPayload?.detail
	const failedNodes: number | undefined =
		typeof errPayload?.data?.failed_nodes === 'number'
			? errPayload.data.failed_nodes
			: undefined

	switch (status) {
		case 400:
			return {
				outcome: 'error',
				statusCode: 400,
				title: backendTitle || 'Invalid item UUID',
				message:
					backendDetail ||
					'The item identifier is not a valid UUID and could not be executed.'
			}
		case 401:
			return {
				outcome: 'error',
				statusCode: 401,
				title: backendTitle || 'Unauthenticated',
				message:
					backendDetail ||
					'Your session is no longer authenticated. Please sign in again and retry.'
			}
		case 404:
			return {
				outcome: 'not_found',
				statusCode: 404,
				title: backendTitle || 'Item not found',
				message:
					backendDetail ||
					'This item was not found in any active node cache. Ensure the item is active and assigned to a healthy node.'
			}
		case 409:
			return {
				outcome: 'already_running',
				statusCode: 409,
				title: backendTitle || 'Item is already running',
				message:
					backendDetail ||
					'A collection for this item is currently in flight. No duplicate execution was queued.'
			}
		case 422:
			return {
				outcome: 'not_schedulable',
				statusCode: 422,
				title: backendTitle || 'Item is not schedulable',
				message:
					backendDetail || 'This item type cannot be triggered manually on a schedule.'
			}
		case 503:
			return {
				outcome: 'unreachable',
				statusCode: 503,
				title: backendTitle || 'Some nodes did not answer',
				message:
					backendDetail ||
					(failedNodes !== undefined
						? `${failedNodes} ${failedNodes === 1 ? 'node' : 'nodes'} did not respond in time.`
						: 'One or more cluster nodes did not respond in time.'),
				failedNodes
			}
		default:
			return {
				outcome: 'error',
				statusCode: typeof status === 'number' ? status : undefined,
				title: backendTitle || 'Execution Failed',
				message:
					backendDetail ||
					error?.message ||
					'An unexpected error occurred while triggering item execution.'
			}
	}
}
