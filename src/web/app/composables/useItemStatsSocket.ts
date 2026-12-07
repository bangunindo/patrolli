// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import appHelper from '@/app/helpers/app.helper'
import { AppWebSocket } from '@/app/services/websocket.service'
import type {
	ItemStatsConnectionState,
	ItemStatsEntry,
	ItemStatsTarget,
	ItemStatsWsMessage
} from '@@/shared/types/item-stats-ws.type'
import { getCurrentInstance, onUnmounted, reactive, watch, type ComputedRef, type Ref } from 'vue'

const MAX_ITEMS_PER_SUBSCRIPTION = 100
const WS_OPEN_STATE = 1
const REFRESH_TIMEOUT_MS = 6000

function makeStatsKey(clusterPrefix: string, itemId: string): string {
	return `${clusterPrefix}:${itemId}`
}

export interface UseItemStatsSocketOptions {
	targets: Ref<ItemStatsTarget[]> | ComputedRef<ItemStatsTarget[]>
	fallbackCluster?: Ref<string | undefined> | ComputedRef<string | undefined>
	createSocket?: (url: string) => AppWebSocket
	refreshTimeoutMs?: number
}

interface RefreshState {
	awaitingAck: boolean
	subscription: number | null
	remainingItemIds: Set<string>
	timeoutId: ReturnType<typeof setTimeout> | null
}

interface ClusterSocketSession {
	clusterPrefix: string
	ws: AppWebSocket
	itemIds: string[]
	itemIdSet: Set<string>
	signature: string
	activeSubscription: number | null
	lastConfirmedSubscription: number | null
	confirmedItemIdSet: Set<string>
	pendingSubscriptions: number
	refreshState: RefreshState
	isClosed: boolean
}

export function useItemStatsSocket(options: UseItemStatsSocketOptions) {
	const statsByKey = reactive<Record<string, ItemStatsEntry>>({})
	const connectionStateByCluster = reactive<Record<string, ItemStatsConnectionState>>({})
	const refreshingByCluster = reactive<Record<string, boolean>>({})
	const sessions = new Map<string, ClusterSocketSession>()

	const refreshTimeoutMs = options.refreshTimeoutMs ?? REFRESH_TIMEOUT_MS

	const socketFactory =
		options.createSocket ??
		((url: string) =>
			new AppWebSocket(url, {
				reconnectInterval: 1500,
				maxReconnectInterval: 15000,
				maxRetries: Infinity
			}))

	function stopRefresh(session: ClusterSocketSession) {
		if (session.refreshState.timeoutId !== null) {
			clearTimeout(session.refreshState.timeoutId)
			session.refreshState.timeoutId = null
		}
		session.refreshState.awaitingAck = false
		session.refreshState.subscription = null
		session.refreshState.remainingItemIds.clear()
		refreshingByCluster[session.clusterPrefix] = false
	}

	function markPendingIfMissing(clusterPrefix: string, itemIds: string[]) {
		for (const itemId of itemIds) {
			const key = makeStatsKey(clusterPrefix, itemId)
			if (!statsByKey[key]) {
				statsByKey[key] = {
					status: 'pending',
					stats: null
				}
			}
		}
	}

	function sendSubscription(session: ClusterSocketSession) {
		if (session.isClosed || session.ws.readyState !== WS_OPEN_STATE) return
		session.activeSubscription = null
		session.pendingSubscriptions += 1
		session.ws.send(JSON.stringify({ item_ids: session.itemIds }))
	}

	function handleMessage(session: ClusterSocketSession, raw: unknown) {
		if (session.isClosed || typeof raw !== 'string') return

		let data: ItemStatsWsMessage
		try {
			data = JSON.parse(raw) as ItemStatsWsMessage
		} catch (err) {
			console.error('[useItemStatsSocket] Failed to parse message:', err)
			return
		}

		if (data.type === 'subscribed') {
			session.pendingSubscriptions = Math.max(0, session.pendingSubscriptions - 1)
			if (session.pendingSubscriptions === 0) {
				session.activeSubscription = data.subscription
				session.lastConfirmedSubscription = data.subscription
				session.confirmedItemIdSet = new Set(data.item_ids)
				if (session.refreshState.awaitingAck) {
					session.refreshState.awaitingAck = false
					if (data.item_ids.length === 0) {
						stopRefresh(session)
					} else {
						session.refreshState.subscription = data.subscription
						session.refreshState.remainingItemIds = new Set(data.item_ids)
					}
				}
			}
			return
		}

		if (data.type === 'error') {
			session.pendingSubscriptions = Math.max(0, session.pendingSubscriptions - 1)
			if (session.pendingSubscriptions === 0) {
				stopRefresh(session)
				// Backend keeps the previous subscription active on error; restore it and unblock new pending items
				session.activeSubscription = session.lastConfirmedSubscription
				for (const itemId of session.itemIds) {
					const key = makeStatsKey(session.clusterPrefix, itemId)
					if (
						!session.confirmedItemIdSet.has(itemId) &&
						statsByKey[key]?.status === 'pending' &&
						!statsByKey[key]?.stats
					) {
						statsByKey[key] = {
							status: 'unavailable',
							stats: null
						}
					}
				}
			}
			console.warn(`[useItemStatsSocket] Server error (${data.code}): ${data.message}`)
			return
		}

		// Ignore frames from superseded subscriptions until the latest subscribed ack arrives
		if (data.subscription !== session.activeSubscription) {
			return
		}

		if (!session.itemIdSet.has(data.item_id)) {
			return
		}

		if (
			session.refreshState.subscription === data.subscription &&
			session.refreshState.remainingItemIds.size > 0
		) {
			session.refreshState.remainingItemIds.delete(data.item_id)
			if (session.refreshState.remainingItemIds.size === 0) {
				stopRefresh(session)
			}
		}

		const key = makeStatsKey(session.clusterPrefix, data.item_id)

		if (data.type === 'available') {
			statsByKey[key] = {
				status: 'available',
				stats: data.stats
			}
			return
		}

		if (data.type === 'unavailable' && !statsByKey[key]?.stats) {
			statsByKey[key] = {
				status: 'unavailable',
				stats: null
			}
		}
	}

	function openSession(clusterPrefix: string, itemIds: string[]) {
		const path = `${clusterPrefix}/ws/v1/items/subscribe_stats`.replace(/^\/\//, '/')
		connectionStateByCluster[clusterPrefix] = 'connecting'

		const ws = socketFactory(path)
		const session: ClusterSocketSession = {
			clusterPrefix,
			ws,
			itemIds,
			itemIdSet: new Set(itemIds),
			signature: itemIds.join(','),
			activeSubscription: null,
			lastConfirmedSubscription: null,
			confirmedItemIdSet: new Set<string>(),
			pendingSubscriptions: 0,
			refreshState: {
				awaitingAck: false,
				subscription: null,
				remainingItemIds: new Set<string>(),
				timeoutId: null
			},
			isClosed: false
		}

		ws.addEventListener('open', () => {
			if (session.isClosed) return
			connectionStateByCluster[clusterPrefix] = 'live'
			session.pendingSubscriptions = 0
			sendSubscription(session)
		})

		ws.addEventListener('message', (event) => {
			handleMessage(session, event.data)
		})

		ws.addEventListener('close', () => {
			if (session.isClosed) return
			session.activeSubscription = null
			session.lastConfirmedSubscription = null
			session.confirmedItemIdSet.clear()
			session.pendingSubscriptions = 0
			stopRefresh(session)
			connectionStateByCluster[clusterPrefix] = 'reconnecting'
		})

		ws.addEventListener('error', () => {
			if (session.isClosed) return
			if (connectionStateByCluster[clusterPrefix] === 'live') {
				connectionStateByCluster[clusterPrefix] = 'reconnecting'
			}
		})

		sessions.set(clusterPrefix, session)
	}

	function closeSession(clusterPrefix: string) {
		const session = sessions.get(clusterPrefix)
		if (!session) return

		session.isClosed = true
		if (session.ws.readyState === WS_OPEN_STATE) {
			session.ws.send(JSON.stringify({ item_ids: [] }))
		}
		session.ws.close()
		sessions.delete(clusterPrefix)
		stopRefresh(session)
		connectionStateByCluster[clusterPrefix] = 'disconnected'
	}

	function syncTargets(targets: ItemStatsTarget[]) {
		if (!import.meta.client && typeof window === 'undefined' && !options.createSocket) {
			return
		}

		const grouped = new Map<string, Set<string>>()
		const activeStatsKeys = new Set<string>()
		const fallback = options.fallbackCluster?.value

		for (const target of targets) {
			if (!target?.item_id) continue
			const prefix = appHelper.resolveClusterBffPrefix(
				target.cluster_url || target.cluster_name || fallback
			)
			if (!prefix) continue

			let idSet = grouped.get(prefix)
			if (!idSet) {
				idSet = new Set<string>()
				grouped.set(prefix, idSet)
			}
			idSet.add(target.item_id)
		}

		for (const clusterPrefix of Array.from(sessions.keys())) {
			if (!grouped.has(clusterPrefix)) {
				closeSession(clusterPrefix)
			}
		}

		for (const [clusterPrefix, idSet] of grouped.entries()) {
			// Slice before sorting so higher-priority targets (e.g. open drawer item) are retained
			const itemIds = Array.from(idSet).slice(0, MAX_ITEMS_PER_SUBSCRIPTION).sort()
			for (const id of itemIds) {
				activeStatsKeys.add(makeStatsKey(clusterPrefix, id))
			}
			const signature = itemIds.join(',')
			markPendingIfMissing(clusterPrefix, itemIds)

			const existing = sessions.get(clusterPrefix)
			if (!existing) {
				openSession(clusterPrefix, itemIds)
			} else if (existing.signature !== signature) {
				if (
					existing.refreshState.awaitingAck ||
					existing.refreshState.subscription !== null
				) {
					stopRefresh(existing)
				}
				existing.itemIds = itemIds
				existing.itemIdSet = new Set(itemIds)
				existing.signature = signature
				sendSubscription(existing)
			}
		}

		for (const cachedKey of Object.keys(statsByKey)) {
			if (!activeStatsKeys.has(cachedKey)) {
				delete statsByKey[cachedKey]
			}
		}
	}

	const stopWatch = watch(
		[() => options.targets.value, () => options.fallbackCluster?.value],
		([targets]) => {
			syncTargets(targets)
		},
		{ immediate: true }
	)

	function getItemStatsEntry(
		itemId?: string | null,
		cluster?: string | null
	): ItemStatsEntry | undefined {
		if (!itemId) return undefined
		const prefix = appHelper.resolveClusterBffPrefix(cluster || options.fallbackCluster?.value)
		if (!prefix) return undefined
		return statsByKey[makeStatsKey(prefix, itemId)]
	}

	function getClusterConnectionState(cluster?: string | null): ItemStatsConnectionState {
		const prefix = appHelper.resolveClusterBffPrefix(cluster || options.fallbackCluster?.value)
		if (!prefix) return 'idle'
		return connectionStateByCluster[prefix] ?? 'idle'
	}

	function isClusterRefreshing(cluster?: string | null): boolean {
		const prefix = appHelper.resolveClusterBffPrefix(cluster || options.fallbackCluster?.value)
		if (!prefix) return false
		return Boolean(refreshingByCluster[prefix])
	}

	function refreshCluster(cluster?: string | null) {
		const prefix = appHelper.resolveClusterBffPrefix(cluster || options.fallbackCluster?.value)
		if (!prefix) return
		const session = sessions.get(prefix)
		if (session && session.itemIds.length > 0 && session.ws.readyState === WS_OPEN_STATE) {
			stopRefresh(session)
			refreshingByCluster[prefix] = true
			session.refreshState.awaitingAck = true
			session.refreshState.timeoutId = setTimeout(() => {
				stopRefresh(session)
			}, refreshTimeoutMs)
			sendSubscription(session)
		}
	}

	function disconnectAll() {
		stopWatch()
		for (const clusterPrefix of Array.from(sessions.keys())) {
			closeSession(clusterPrefix)
		}
	}

	if (getCurrentInstance()) {
		onUnmounted(() => {
			disconnectAll()
		})
	}

	return {
		statsByKey,
		connectionStateByCluster,
		getItemStatsEntry,
		getClusterConnectionState,
		isClusterRefreshing,
		refreshCluster,
		disconnectAll
	}
}
