// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import appHelper from '@/app/helpers/app.helper'
import { useItemStatsSocket } from '@/composables/useItemStatsSocket'
import type { AppWebSocket } from '@/app/services/websocket.service'
import type { ItemsStatsResponse } from '@@/shared/generated/patrolliAPI.schemas.type'
import type { ItemStatsTarget } from '@@/shared/types/item-stats-ws.type'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

class FakeAppWebSocket extends EventTarget {
	public readyState = 0
	public sent: string[] = []
	public closed = false
	public readonly url: string

	constructor(url: string) {
		super()
		this.url = url
	}

	public open() {
		this.readyState = 1
		this.dispatchEvent(new Event('open'))
	}

	public receive(payload: unknown) {
		this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }))
	}

	public drop() {
		this.readyState = 3
		this.dispatchEvent(new Event('close'))
	}

	public send(data: string) {
		this.sent.push(data)
	}

	public close() {
		this.closed = true
		this.readyState = 3
	}
}

function makeStatsResponse(checks: number): ItemsStatsResponse {
	return {
		since: '2026-12-04T00:00:00Z',
		snapshot: {
			activity_fail: [],
			activity_ok: [],
			activity_window_end: '2026-12-04T12:00:00Z',
			consecutive_failures: 0,
			last_attempt: '2026-12-04T12:00:00Z',
			last_duration_ms: 12,
			last_failure: null,
			last_lag_ms: 1,
			last_nonempty: '2026-12-04T12:00:00Z',
			last_record_count: 5,
			last_success: '2026-12-04T12:00:00Z',
			next_check: '2026-12-04T12:00:30Z',
			recent_failures: [],
			retries: 0,
			state: 'ok',
			total_checks: checks,
			total_dropped: 0,
			total_failures: 0,
			total_records: checks * 5
		}
	}
}

describe('useItemStatsSocket', () => {
	it('opens one WebSocket per cluster, deduplicates item_ids, and applies available updates', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([
			{ item_id: 'item-2', cluster_url: 'cluster-a' },
			{ item_id: 'item-1', cluster_url: 'cluster-a' },
			{ item_id: 'item-1', cluster_url: 'cluster-a' }
		])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		expect(sockets).toHaveLength(1)
		expect(sockets[0]!.url).toBe('/cluster-a/ws/v1/items/subscribe_stats')
		expect(composable.getClusterConnectionState('cluster-a')).toBe('connecting')
		expect(composable.getItemStatsEntry('item-1', 'cluster-a')?.status).toBe('pending')

		sockets[0]!.open()
		expect(composable.getClusterConnectionState('cluster-a')).toBe('live')
		expect(sockets[0]!.sent).toEqual([JSON.stringify({ item_ids: ['item-1', 'item-2'] })])

		sockets[0]!.receive({
			type: 'subscribed',
			subscription: 1,
			item_ids: ['item-1', 'item-2']
		})
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(10)
		})
		sockets[0]!.receive({
			type: 'unavailable',
			subscription: 1,
			round: 1,
			item_id: 'item-2'
		})

		expect(composable.getItemStatsEntry('item-1', 'cluster-a')?.status).toBe('available')
		expect(
			composable.getItemStatsEntry('item-1', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(10)
		expect(composable.getItemStatsEntry('item-2', 'cluster-a')?.status).toBe('unavailable')
		expect(composable.getItemStatsEntry('item-2', 'cluster-a')?.stats).toBeNull()

		composable.disconnectAll()
	})

	it('updates subscription on the same socket and ignores stale subscription frames', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([{ item_id: 'item-1', cluster_url: 'cluster-a' }])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['item-1'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(5)
		})

		targets.value = [
			{ item_id: 'item-1', cluster_url: 'cluster-a' },
			{ item_id: 'item-2', cluster_url: 'cluster-a' }
		]
		await nextTick()

		expect(sockets).toHaveLength(1)
		expect(sockets[0]!.sent).toEqual([
			JSON.stringify({ item_ids: ['item-1'] }),
			JSON.stringify({ item_ids: ['item-1', 'item-2'] })
		])

		// Stale frame from subscription 1 while awaiting ack for subscription 2
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 2,
			item_id: 'item-1',
			stats: makeStatsResponse(999)
		})
		expect(
			composable.getItemStatsEntry('item-1', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(5)

		sockets[0]!.receive({
			type: 'subscribed',
			subscription: 2,
			item_ids: ['item-1', 'item-2']
		})
		sockets[0]!.receive({
			type: 'available',
			subscription: 2,
			round: 1,
			item_id: 'item-2',
			stats: makeStatsResponse(42)
		})
		expect(
			composable.getItemStatsEntry('item-2', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(42)

		// Removing item-1 prunes its cached stats entry
		targets.value = [{ item_id: 'item-2', cluster_url: 'cluster-a' }]
		await nextTick()
		expect(composable.getItemStatsEntry('item-1', 'cluster-a')).toBeUndefined()
		expect(
			composable.getItemStatsEntry('item-2', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(42)

		composable.disconnectAll()
	})

	it('supports multi-cluster targets and closes unused cluster sockets', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([
			{ item_id: 'item-a', cluster_url: 'cluster-a' },
			{ item_id: 'item-b', cluster_url: 'cluster-b' }
		])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		expect(sockets.map((s) => s.url)).toEqual([
			'/cluster-a/ws/v1/items/subscribe_stats',
			'/cluster-b/ws/v1/items/subscribe_stats'
		])
		sockets[0]!.open()
		sockets[1]!.open()

		targets.value = [{ item_id: 'item-a', cluster_url: 'cluster-a' }]
		await nextTick()

		expect(sockets[0]!.closed).toBe(false)
		expect(sockets[1]!.closed).toBe(true)
		expect(sockets[1]!.sent.at(-1)).toBe(JSON.stringify({ item_ids: [] }))
		expect(composable.getClusterConnectionState('cluster-b')).toBe('disconnected')

		composable.disconnectAll()
	})

	it('preserves last snapshot on reconnect and re-subscribes on manual refresh', () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([{ item_id: 'item-1', cluster_url: 'cluster-a' }])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['item-1'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(7)
		})

		// Transient unavailable does not wipe existing snapshot
		sockets[0]!.receive({
			type: 'unavailable',
			subscription: 1,
			round: 2,
			item_id: 'item-1'
		})
		expect(
			composable.getItemStatsEntry('item-1', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(7)

		// Drop connection -> reconnecting, snapshot preserved
		sockets[0]!.drop()
		expect(composable.getClusterConnectionState('cluster-a')).toBe('reconnecting')
		expect(
			composable.getItemStatsEntry('item-1', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(7)

		// Reconnect re-subscribes
		sockets[0]!.open()
		expect(composable.getClusterConnectionState('cluster-a')).toBe('live')
		expect(sockets[0]!.sent).toHaveLength(2)

		// Manual refresh re-sends subscription immediately
		composable.refreshCluster('cluster-a')
		expect(sockets[0]!.sent).toHaveLength(3)

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
		sockets[0]!.receive({ type: 'error', code: 'invalid_request', message: 'bad payload' })
		expect(warnSpy).toHaveBeenCalledOnce()
		warnSpy.mockRestore()

		composable.disconnectAll()
	})

	it('ignores superseded in-flight subscribed acks and prevents zombie cache entries', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([{ item_id: 'item-1', cluster_url: 'cluster-a' }])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		// Second subscription sent before first subscribed ack arrives
		targets.value = [{ item_id: 'item-2', cluster_url: 'cluster-a' }]
		await nextTick()

		expect(sockets[0]!.sent).toEqual([
			JSON.stringify({ item_ids: ['item-1'] }),
			JSON.stringify({ item_ids: ['item-2'] })
		])

		// Stale ack + frame for subscription 1 must be ignored and must not re-add item-1
		sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['item-1'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(11)
		})
		expect(composable.getItemStatsEntry('item-1', 'cluster-a')).toBeUndefined()

		// Ack for subscription 2 activates updates; frames for unsubscribed IDs remain ignored
		sockets[0]!.receive({ type: 'subscribed', subscription: 2, item_ids: ['item-2'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 2,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(99)
		})
		sockets[0]!.receive({
			type: 'available',
			subscription: 2,
			round: 1,
			item_id: 'item-2',
			stats: makeStatsResponse(22)
		})

		expect(composable.getItemStatsEntry('item-1', 'cluster-a')).toBeUndefined()
		expect(
			composable.getItemStatsEntry('item-2', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(22)

		composable.disconnectAll()
	})

	it('decrements pendingSubscriptions on server error so subsequent acks still activate', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([{ item_id: 'item-1', cluster_url: 'cluster-a' }])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		targets.value = [{ item_id: 'item-2', cluster_url: 'cluster-a' }]
		await nextTick()

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
		sockets[0]!.receive({ type: 'error', code: 'invalid_request', message: 'rejected' })
		warnSpy.mockRestore()

		sockets[0]!.receive({ type: 'subscribed', subscription: 2, item_ids: ['item-2'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 2,
			round: 1,
			item_id: 'item-2',
			stats: makeStatsResponse(33)
		})
		expect(
			composable.getItemStatsEntry('item-2', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(33)

		composable.disconnectAll()
	})

	it('preserves target priority order when truncating to 100 items', () => {
		const sockets: FakeAppWebSocket[] = []
		const tableTargets: ItemStatsTarget[] = Array.from({ length: 100 }, (_, i) => ({
			item_id: `item-${String(i).padStart(3, '0')}`,
			cluster_url: 'cluster-a'
		}))
		// High-priority drawer item placed first with a lexicographically last ID
		const targets = ref<ItemStatsTarget[]>([
			{ item_id: 'zzz-drawer-item', cluster_url: 'cluster-a' },
			...tableTargets
		])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		const payload = JSON.parse(sockets[0]!.sent[0]!) as { item_ids: string[] }
		expect(payload.item_ids).toHaveLength(100)
		expect(payload.item_ids).toContain('zzz-drawer-item')
		expect(payload.item_ids).not.toContain('item-099')

		composable.disconnectAll()
	})

	it('restores last confirmed subscription and marks unconfirmed pending items unavailable on server error', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([{ item_id: 'item-1', cluster_url: 'cluster-a' }])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['item-1'] })
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'item-1',
			stats: makeStatsResponse(10)
		})

		targets.value = [
			{ item_id: 'item-1', cluster_url: 'cluster-a' },
			{ item_id: 'bad-id', cluster_url: 'cluster-a' }
		]
		await nextTick()
		expect(composable.getItemStatsEntry('bad-id', 'cluster-a')?.status).toBe('pending')

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
		sockets[0]!.receive({
			type: 'error',
			code: 'invalid_request',
			message: 'Expected item_ids containing UUIDs'
		})
		warnSpy.mockRestore()

		// Unconfirmed new item should no longer stay stuck in pending
		expect(composable.getItemStatsEntry('bad-id', 'cluster-a')?.status).toBe('unavailable')

		// Subsequent updates on the previously confirmed subscription still apply
		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 2,
			item_id: 'item-1',
			stats: makeStatsResponse(15)
		})
		expect(
			composable.getItemStatsEntry('item-1', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(15)

		composable.disconnectAll()
	})

	it('tracks isClusterRefreshing until round 1 completes, or on error, close, and fallback timeout', () => {
		vi.useFakeTimers()
		try {
			const sockets: FakeAppWebSocket[] = []
			const targets = ref<ItemStatsTarget[]>([
				{ item_id: 'item-1', cluster_url: 'cluster-a' },
				{ item_id: 'item-2', cluster_url: 'cluster-a' }
			])

			const composable = useItemStatsSocket({
				targets,
				refreshTimeoutMs: 6000,
				createSocket: (url) => {
					const sock = new FakeAppWebSocket(url)
					sockets.push(sock)
					return sock as unknown as AppWebSocket
				}
			})

			// Calling refresh before socket opens does not stick refreshing to true
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			sockets[0]!.open()
			sockets[0]!.receive({
				type: 'subscribed',
				subscription: 1,
				item_ids: ['item-1', 'item-2']
			})
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Manual refresh stays true across subscribed ack until every item reports in round 1
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)

			sockets[0]!.receive({
				type: 'subscribed',
				subscription: 2,
				item_ids: ['item-1', 'item-2']
			})
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)

			sockets[0]!.receive({
				type: 'available',
				subscription: 2,
				round: 1,
				item_id: 'item-1',
				stats: makeStatsResponse(10)
			})
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)

			sockets[0]!.receive({
				type: 'unavailable',
				subscription: 2,
				round: 1,
				item_id: 'item-2'
			})
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Fallback timeout stops refreshing if server never finishes the round
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)
			sockets[0]!.receive({
				type: 'subscribed',
				subscription: 3,
				item_ids: ['item-1', 'item-2']
			})
			vi.advanceTimersByTime(5999)
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)
			vi.advanceTimersByTime(1)
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Empty subscribed list stops refreshing immediately
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)
			sockets[0]!.receive({ type: 'subscribed', subscription: 4, item_ids: [] })
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Error stops refreshing immediately
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)
			const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			sockets[0]!.receive({ type: 'error', code: 'invalid_request', message: 'rejected' })
			warnSpy.mockRestore()
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Socket drop stops refreshing immediately
			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)
			sockets[0]!.drop()
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			composable.disconnectAll()
		} finally {
			vi.useRealTimers()
		}
	})

	it('isolates cached stats by cluster when two clusters share the same item_id', async () => {
		const sockets: FakeAppWebSocket[] = []
		const targets = ref<ItemStatsTarget[]>([
			{ item_id: 'shared-id', cluster_url: 'cluster-a' },
			{ item_id: 'shared-id', cluster_url: 'cluster-b' }
		])

		const composable = useItemStatsSocket({
			targets,
			createSocket: (url) => {
				const sock = new FakeAppWebSocket(url)
				sockets.push(sock)
				return sock as unknown as AppWebSocket
			}
		})

		sockets[0]!.open()
		sockets[1]!.open()
		sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['shared-id'] })
		sockets[1]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['shared-id'] })

		sockets[0]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'shared-id',
			stats: makeStatsResponse(10)
		})
		sockets[1]!.receive({
			type: 'available',
			subscription: 1,
			round: 1,
			item_id: 'shared-id',
			stats: makeStatsResponse(25)
		})

		expect(
			composable.getItemStatsEntry('shared-id', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(10)
		expect(
			composable.getItemStatsEntry('shared-id', 'cluster-b')?.stats?.snapshot.total_checks
		).toBe(25)

		// Removing shared-id from cluster-b prunes only cluster-b's entry
		targets.value = [{ item_id: 'shared-id', cluster_url: 'cluster-a' }]
		await nextTick()

		expect(
			composable.getItemStatsEntry('shared-id', 'cluster-a')?.stats?.snapshot.total_checks
		).toBe(10)
		expect(composable.getItemStatsEntry('shared-id', 'cluster-b')).toBeUndefined()

		composable.disconnectAll()
	})

	it('stops pending refresh state when targets change while awaiting subscribed ack', async () => {
		vi.useFakeTimers()
		try {
			const sockets: FakeAppWebSocket[] = []
			const targets = ref<ItemStatsTarget[]>([
				{ item_id: 'item-1', cluster_url: 'cluster-a' }
			])

			const composable = useItemStatsSocket({
				targets,
				refreshTimeoutMs: 6000,
				createSocket: (url) => {
					const sock = new FakeAppWebSocket(url)
					sockets.push(sock)
					return sock as unknown as AppWebSocket
				}
			})

			sockets[0]!.open()
			sockets[0]!.receive({ type: 'subscribed', subscription: 1, item_ids: ['item-1'] })

			composable.refreshCluster('cluster-a')
			expect(composable.isClusterRefreshing('cluster-a')).toBe(true)

			// Targets change before subscribed ack for refresh arrives
			targets.value = [
				{ item_id: 'item-1', cluster_url: 'cluster-a' },
				{ item_id: 'item-2', cluster_url: 'cluster-a' }
			]
			await nextTick()

			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			// Subsequent acks for the superseded refresh and new subscription keep refreshing false
			sockets[0]!.receive({ type: 'subscribed', subscription: 2, item_ids: ['item-1'] })
			sockets[0]!.receive({
				type: 'subscribed',
				subscription: 3,
				item_ids: ['item-1', 'item-2']
			})
			expect(composable.isClusterRefreshing('cluster-a')).toBe(false)

			composable.disconnectAll()
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('appHelper.resolveClusterBffPrefix', () => {
	it('resolves cluster names, clientPaths, and full URLs against configured clusters', () => {
		const spy = vi.spyOn(appHelper, 'getBaseURLs').mockReturnValue([
			{ name: 'Cluster Alpha', alias: 'alpha', label: 'Cluster Alpha', value: '/alpha' },
			{
				name: 'Cluster Beta',
				alias: 'beta',
				label: 'Cluster Beta',
				value: 'https://beta.example.com/api'
			},
			{
				name: 'Cluster #1?%',
				alias: 'special',
				label: 'Cluster #1?%',
				value: 'https://special.example.com/api'
			},
			{
				name: 'Cluster Gamma',
				alias: 'gamma',
				label: 'Cluster Gamma',
				value: 'https://gamma.example.com'
			},
			{
				name: 'prod/us-east',
				alias: 'prod-us-east',
				label: 'prod/us-east',
				value: '/prod/us-east'
			}
		])

		expect(appHelper.resolveClusterBffPrefix('Cluster Alpha')).toBe('/alpha')
		expect(appHelper.resolveClusterBffPrefix('/alpha/')).toBe('/alpha')
		expect(appHelper.resolveClusterBffPrefix('https://localhost:3000/alpha')).toBe('/alpha')
		expect(appHelper.resolveClusterBffPrefix('Cluster Beta')).toBe('/Cluster%20Beta')
		expect(appHelper.resolveClusterBffPrefix('beta')).toBe('/Cluster%20Beta')
		expect(appHelper.resolveClusterBffPrefix('https://beta.example.com/api')).toBe(
			'/Cluster%20Beta'
		)
		expect(appHelper.resolveClusterBffPrefix('https://beta.example.com/api/')).toBe(
			'/Cluster%20Beta'
		)
		expect(appHelper.resolveClusterBffPrefix('Cluster Gamma')).toBe('/Cluster%20Gamma')
		expect(appHelper.resolveClusterBffPrefix('https://special.example.com/api')).toBe(
			'/Cluster%20%231%3F%25'
		)
		expect(appHelper.resolveClusterBffPrefix('prod/us-east')).toBe('/prod%2Fus-east')
		expect(appHelper.resolveClusterBffPrefix('https://unknown.example.com/custom-path')).toBe(
			'/custom-path'
		)
		expect(appHelper.resolveClusterBffPrefix('https://unknown.example.com/a/b/c')).toBe('/a')
		expect(appHelper.resolveClusterBffPrefix('https://unknown.example.com/')).toBe('')
		expect(
			appHelper.resolveClusterBffPrefix('https://unknown.example.com/Cluster%20Beta')
		).toBe('/Cluster%20Beta')
		expect(appHelper.resolveClusterBffPrefix('HTTPS://localhost:3000/alpha')).toBe('/alpha')

		spy.mockRestore()
	})
})
