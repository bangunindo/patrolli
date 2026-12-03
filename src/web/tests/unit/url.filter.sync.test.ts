// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { reactive, nextTick } from 'vue'

const mockRoute = reactive({
	query: {} as Record<string, any>,
	path: '/configuration/item'
})

const mockReplace = vi.fn(async ({ query }: { query: Record<string, any> }) => {
	mockRoute.query = { ...query }
})

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		replace: mockReplace,
		push: vi.fn()
	})
}))

import { useUrlFilterSync } from '@/composables/useUrlFilterSync'

describe('useUrlFilterSync', () => {
	beforeEach(() => {
		mockRoute.query = {}
		mockReplace.mockClear()
	})

	it('reads and parses string, number, comma-separated array, pagination, and sort params', () => {
		mockRoute.query = {
			name: '  router-1  ',
			adm_status: '1',
			types: 'http,snmp,http,invalid',
			host_ids: ['h1,h2', 'h3'],
			page: '3',
			limit: '25',
			order_by: 'name',
			order_dir: 'desc'
		}

		const sync = useUrlFilterSync(
			{
				name: { type: 'string' },
				adm_status: { type: 'number', allowed: [0, 1] },
				types: { type: 'string[]', allowed: ['http', 'snmp', 'icmp'] },
				host_ids: { type: 'string[]' }
			},
			{
				allowedSortKeys: ['name']
			}
		)

		const parsed = sync.readFromRoute()
		expect(parsed).toEqual({
			filters: {
				name: 'router-1',
				adm_status: 1,
				types: ['http', 'snmp'],
				host_ids: ['h1', 'h2', 'h3']
			},
			page: 3,
			limit: 25,
			order_by: 'name',
			order_dir: 'desc'
		})
	})

	it('falls back to safe defaults for invalid values', () => {
		mockRoute.query = {
			adm_status: '99',
			page: '-2',
			limit: '999',
			order_by: 'unknown_col',
			order_dir: 'sideways'
		}

		const sync = useUrlFilterSync(
			{
				adm_status: { type: 'number', allowed: [0, 1] }
			},
			{
				allowedSortKeys: ['name']
			}
		)

		expect(sync.readFromRoute()).toEqual({
			filters: {
				adm_status: undefined
			},
			page: 1,
			limit: 10,
			order_by: undefined,
			order_dir: undefined
		})
	})

	it('serializes arrays as comma-separated, omits defaults, and preserves unmanaged params like cluster', async () => {
		mockRoute.query = {
			cluster: 'cluster-a',
			name: 'old'
		}

		const sync = useUrlFilterSync(
			{
				name: { type: 'string' },
				adm_status: { type: 'number', allowed: [0, 1] },
				types: { type: 'string[]' }
			},
			{
				allowedSortKeys: ['name']
			}
		)

		await sync.syncToRoute({
			filters: {
				name: 'web',
				adm_status: 0,
				types: ['http', 'snmp', 'http']
			},
			page: 1,
			limit: 10,
			order_by: 'name',
			order_dir: 'asc'
		})

		expect(mockReplace).toHaveBeenCalledTimes(1)
		expect(mockRoute.query).toEqual({
			cluster: 'cluster-a',
			name: 'web',
			adm_status: '0',
			types: 'http,snmp',
			order_by: 'name',
			order_dir: 'asc'
		})
	})

	it('skips router.replace when serialized query is unchanged', async () => {
		mockRoute.query = {
			cluster: 'cluster-a',
			name: 'web'
		}

		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		await sync.syncToRoute({
			filters: { name: 'web' },
			page: 1,
			limit: 10
		})

		expect(mockReplace).not.toHaveBeenCalled()
	})

	it('ignores self-triggered route changes and fires callback on external Back/Forward changes', async () => {
		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		const onExternal = vi.fn()
		const stop = sync.watchExternalRouteChange(onExternal)

		await sync.syncToRoute({
			filters: { name: 'self-update' },
			page: 1,
			limit: 10
		})
		await nextTick()
		expect(onExternal).not.toHaveBeenCalled()

		mockRoute.query = { name: 'from-history', page: '2' }
		await nextTick()
		expect(onExternal).toHaveBeenCalledTimes(1)
		expect(onExternal).toHaveBeenCalledWith({
			filters: { name: 'from-history' },
			page: 2,
			limit: 10,
			order_by: undefined,
			order_dir: undefined
		})

		stop()
	})

	it('validates json-object fields and drops invalid, non-object, or empty object values', async () => {
		const sync = useUrlFilterSync({
			labels: { type: 'json-object' }
		})

		mockRoute.query = { labels: ' { "env": "prod", "tier": "web" } ' }
		expect(sync.readFromRoute().filters.labels).toBe('{"env":"prod","tier":"web"}')

		for (const invalid of ['not-json', '{}', '[]', '"text"', '123', 'null', '   ']) {
			mockRoute.query = { labels: invalid }
			expect(sync.readFromRoute().filters.labels).toBeUndefined()
		}

		mockRoute.query = { cluster: 'cluster-a' }
		await sync.syncToRoute({
			filters: { labels: '{}' },
			page: 1,
			limit: 10
		})
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })

		await sync.syncToRoute({
			filters: { labels: ' { "env": "prod" } ' },
			page: 1,
			limit: 10
		})
		expect(mockRoute.query).toEqual({
			cluster: 'cluster-a',
			labels: '{"env":"prod"}'
		})
	})

	it('ignores rapid consecutive syncToRoute writes without firing onExternalChange', async () => {
		const sync = useUrlFilterSync({
			name: { type: 'string' },
			adm_status: { type: 'number', allowed: [0, 1] }
		})

		const onExternal = vi.fn()
		const stop = sync.watchExternalRouteChange(onExternal)

		const firstWrite = sync.syncToRoute({
			filters: { name: 'router' },
			page: 1,
			limit: 10
		})
		const secondWrite = sync.syncToRoute({
			filters: { name: 'router', adm_status: 1 },
			page: 1,
			limit: 10
		})

		await Promise.all([firstWrite, secondWrite])
		await nextTick()

		expect(onExternal).not.toHaveBeenCalled()

		mockRoute.query = { name: 'external' }
		await nextTick()
		expect(onExternal).toHaveBeenCalledTimes(1)
		expect(onExternal).toHaveBeenCalledWith({
			filters: { name: 'external', adm_status: undefined },
			page: 1,
			limit: 10,
			order_by: undefined,
			order_dir: undefined
		})

		stop()
	})

	it('cleans up pending signature when router.replace rejects so future external changes still fire', async () => {
		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		const onExternal = vi.fn()
		const stop = sync.watchExternalRouteChange(onExternal)

		mockReplace.mockRejectedValueOnce(new Error('navigation aborted'))

		await expect(
			sync.syncToRoute({
				filters: { name: 'aborted' },
				page: 1,
				limit: 10
			})
		).resolves.toBeUndefined()

		mockRoute.query = { name: 'aborted' }
		await nextTick()

		expect(onExternal).toHaveBeenCalledTimes(1)
		expect(onExternal).toHaveBeenCalledWith({
			filters: { name: 'aborted' },
			page: 1,
			limit: 10,
			order_by: undefined,
			order_dir: undefined
		})

		stop()
	})

	it('does not swallow subsequent external navigations after rapid A -> B -> A writes', async () => {
		mockRoute.query = { name: 'alpha' }
		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		const onExternal = vi.fn()
		const stop = sync.watchExternalRouteChange(onExternal)

		const writeB = sync.syncToRoute({ filters: { name: 'beta' }, page: 1, limit: 10 })
		const writeA = sync.syncToRoute({ filters: { name: 'alpha' }, page: 1, limit: 10 })
		await Promise.all([writeB, writeA])
		await nextTick()
		await nextTick()

		expect(onExternal).not.toHaveBeenCalled()

		mockRoute.query = { name: 'beta' }
		await nextTick()

		expect(onExternal).toHaveBeenCalledTimes(1)
		expect(onExternal).toHaveBeenCalledWith({
			filters: { name: 'beta' },
			page: 1,
			limit: 10,
			order_by: undefined,
			order_dir: undefined
		})

		stop()
	})

	it('rejects non-safe integer page values and avoids delimiter collisions for & and = in values', async () => {
		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		mockRoute.query = { page: '99999999999999999999999' }
		expect(sync.readFromRoute().page).toBe(1)

		mockRoute.query = {}
		await sync.syncToRoute({
			filters: { name: 'a&b=1' },
			page: Number.POSITIVE_INFINITY,
			limit: 10
		})
		expect(mockRoute.query).toEqual({ name: 'a&b=1' })
	})

	it('strips non-primitive values and normalizes primitives in json-object queries', () => {
		const sync = useUrlFilterSync({
			labels: { type: 'json-object' }
		})

		mockRoute.query = {
			labels: JSON.stringify({
				env: 'prod',
				retries: 3,
				active: true,
				nested: { a: 1 },
				arr: [1, 2],
				empty: null,
				'   ': 'ignored'
			})
		}
		expect(sync.readFromRoute().filters.labels).toBe(
			JSON.stringify({ env: 'prod', retries: '3', active: 'true' })
		)

		mockRoute.query = {
			labels: JSON.stringify({ nested: { a: 1 }, empty: null })
		}
		expect(sync.readFromRoute().filters.labels).toBeUndefined()
	})

	it('does not remove a later identical-signature pending write during earlier nextTick cleanup', async () => {
		const sync = useUrlFilterSync({
			name: { type: 'string' }
		})

		const onExternal = vi.fn()
		const stop = sync.watchExternalRouteChange(onExternal)

		let resolveSecondA!: () => void
		mockReplace
			.mockImplementationOnce(async ({ query }) => {
				mockRoute.query = { ...query }
			})
			.mockImplementationOnce(async ({ query }) => {
				mockRoute.query = { ...query }
			})
			.mockImplementationOnce(
				({ query }) =>
					new Promise<void>((resolve) => {
						resolveSecondA = () => {
							mockRoute.query = { ...query }
							resolve()
						}
					})
			)

		await sync.syncToRoute({ filters: { name: 'alpha' }, page: 1, limit: 10 })
		await sync.syncToRoute({ filters: { name: 'beta' }, page: 1, limit: 10 })
		const secondA = sync.syncToRoute({ filters: { name: 'alpha' }, page: 1, limit: 10 })

		await nextTick()
		resolveSecondA()
		await secondA
		await nextTick()

		expect(onExternal).not.toHaveBeenCalled()
		stop()
	})
})
