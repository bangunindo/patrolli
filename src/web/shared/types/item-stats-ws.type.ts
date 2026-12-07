// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { ItemsStatsResponse } from '@@/shared/generated/patrolliAPI.schemas.type'

export interface ItemStatsWsSubscribedMessage {
	type: 'subscribed'
	subscription: number
	item_ids: string[]
}

export interface ItemStatsWsAvailableMessage {
	type: 'available'
	subscription: number
	round: number
	item_id: string
	stats: ItemsStatsResponse
}

export interface ItemStatsWsUnavailableMessage {
	type: 'unavailable'
	subscription: number
	round: number
	item_id: string
}

export interface ItemStatsWsErrorMessage {
	type: 'error'
	code: string
	message: string
}

export type ItemStatsWsMessage =
	| ItemStatsWsSubscribedMessage
	| ItemStatsWsAvailableMessage
	| ItemStatsWsUnavailableMessage
	| ItemStatsWsErrorMessage

export type ItemStatsConnectionState =
	| 'idle'
	| 'connecting'
	| 'live'
	| 'reconnecting'
	| 'disconnected'

export type ItemStatsStatus = 'pending' | 'available' | 'unavailable'

export interface ItemStatsEntry {
	status: ItemStatsStatus
	stats: ItemsStatsResponse | null
}

export interface ItemStatsTarget {
	item_id: string
	cluster_url?: string | null
	cluster_name?: string | null
}
