// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

const mockRoute = reactive({
	query: {} as Record<string, any>,
	path: '/configuration/host'
})

const mockReplace = vi.fn(async ({ query }: { query: Record<string, any> }): Promise<unknown> => {
	mockRoute.query = { ...query }
	return undefined
})

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		replace: mockReplace,
		push: vi.fn()
	})
}))

import appHelper from '@/app/helpers/app.helper'
import { useAppStore } from '@/stores/app.store'
import { useClusterUrlSync } from '@/composables/useClusterUrlSync'

describe('useClusterUrlSync', () => {
	const clusters = [
		{ name: 'cluster-a', label: 'Cluster A', value: 'https://cluster-a.local', alias: 'a' },
		{ name: 'cluster-b', label: 'Cluster B', value: 'https://cluster-b.local', alias: 'b' }
	]

	beforeEach(() => {
		setActivePinia(createPinia())
		mockRoute.path = '/configuration/host'
		mockRoute.query = {}
		mockReplace.mockClear()
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = null
	})

	it('updates activeClusterURL from valid ?cluster= query (overriding previous state)', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-b', name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
		expect(mockReplace).not.toHaveBeenCalled()
	})

	it('falls back to valid activeClusterURL and cleans invalid ?cluster= and stale filters from URL', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'non-existent', name: 'router', host_ids: 'h1' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-a' }
		})
		expect(appHelper.getClusterUrls('non-existent')).toBeUndefined()
		expect(appHelper.getClusterUrls('cluster-a')).toEqual(['https://cluster-a.local'])
	})

	it('falls back to first available cluster when ?cluster= is invalid and activeClusterURL is stale', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://removed-cluster.local'
		mockRoute.query = { cluster: 'non-existent', name: 'router', host_ids: 'h1' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-a' }
		})
	})

	it('selects first available cluster and writes ?cluster= when both URL and state are empty', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = null
		mockRoute.query = { name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { name: 'router', cluster: 'cluster-a' }
		})
	})

	it('syncs persisted activeClusterURL to URL on initial mount when ?cluster= is absent', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(mockReplace).toHaveBeenCalledWith({
			query: { name: 'router', cluster: 'cluster-a' }
		})
	})

	it('preserves activeClusterURL and restores ?cluster= when ?cluster= is removed on non-initial navigation', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = {}

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-a' }
		})
	})

	it('clears page filter params and sets only ?cluster= when user changes header cluster', async () => {
		const appStore = useAppStore()
		mockRoute.query = {
			cluster: 'cluster-a',
			name: 'router',
			host_ids: 'h1,h2',
			page: '2'
		}

		const { onHeaderClusterChange } = useClusterUrlSync()
		await onHeaderClusterChange('https://cluster-b.local')

		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-b' }
		})
		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
	})

	it('ignores clearing header cluster to null so an active cluster always remains selected', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-a', name: 'router' }

		const { onHeaderClusterChange } = useClusterUrlSync()
		await onHeaderClusterChange(null)

		expect(mockReplace).not.toHaveBeenCalled()
		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
	})

	it('ignores unknown cluster values in onHeaderClusterChange', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-a', name: 'router' }

		const { onHeaderClusterChange } = useClusterUrlSync()
		await onHeaderClusterChange('https://unknown-cluster.local')

		expect(mockReplace).not.toHaveBeenCalled()
		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
	})

	it('builds internal navigation routes carrying active ?cluster=', () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-b.local'

		const { buildRouteWithCluster } = useClusterUrlSync()
		expect(buildRouteWithCluster('/configuration/item')).toEqual({
			path: '/configuration/item',
			query: { cluster: 'cluster-b' }
		})
		expect(buildRouteWithCluster('/configuration/host', { monitored_by: 'node-1' })).toEqual({
			path: '/configuration/host',
			query: { monitored_by: 'node-1', cluster: 'cluster-b' }
		})
	})

	it('appends ?cluster= in single-cluster mode while preserving existing filters', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([clusters[0]])
		mockRoute.query = { adm_status: '1' }

		const { syncClusterFromRoute, buildRouteWithCluster } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { adm_status: '1', cluster: 'cluster-a' }
		})
		expect(buildRouteWithCluster('/configuration/item')).toEqual({
			path: '/configuration/item',
			query: { cluster: 'cluster-a' }
		})
	})

	it('forces URL to locked cluster and clears stale filters when URL has a different cluster in single-cluster or readonly mode', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-b', host_ids: 'h1', name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-a' }
		})
	})

	it('appends ?cluster= in local login readonly mode when ?cluster= is absent', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { name: 'router', cluster: 'cluster-a' }
		})
	})

	it('canonicalizes non-canonical ?cluster= values to clusterName in multi-cluster mode while preserving other params', async () => {
		const appStore = useAppStore()
		mockRoute.query = { cluster: 'https://cluster-b.local', name: 'router', page: '2' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { cluster: 'cluster-b', name: 'router', page: '2' }
		})
	})

	it('serializes concurrent syncClusterFromRoute calls without duplicate router.replace', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { name: 'router' }

		let releaseReplace!: () => void
		mockReplace.mockImplementationOnce(async ({ query }: { query: Record<string, any> }) => {
			await new Promise<void>((resolve) => {
				releaseReplace = resolve
			})
			mockRoute.query = { ...query }
		})

		const { syncClusterFromRoute } = useClusterUrlSync()
		const first = syncClusterFromRoute()
		const second = syncClusterFromRoute()

		expect(mockReplace).toHaveBeenCalledTimes(1)
		releaseReplace()
		await Promise.all([first, second])

		expect(mockReplace).toHaveBeenCalledTimes(1)
		expect(mockRoute.query).toEqual({ name: 'router', cluster: 'cluster-a' })
	})

	it('preserves readonly when coalescing concurrent syncClusterFromRoute calls', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = {}

		let releaseReplace!: () => void
		mockReplace.mockImplementationOnce(async ({ query }: { query: Record<string, any> }) => {
			await new Promise<void>((resolve) => {
				releaseReplace = resolve
			})
			mockRoute.query = { ...query }
		})

		const { syncClusterFromRoute } = useClusterUrlSync()
		const first = syncClusterFromRoute({ readonly: true })
		mockRoute.query = { cluster: 'cluster-b' }
		const second = syncClusterFromRoute({ readonly: true })
		const third = syncClusterFromRoute({})

		releaseReplace()
		await Promise.all([first, second, third])

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })
	})

	it('validates persisted activeClusterURL in readonly multi-cluster mode and falls back to default', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://removed-cluster.local'
		mockRoute.query = {}

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })
	})

	it('extracts first non-empty cluster value from array query parameters', async () => {
		const appStore = useAppStore()
		mockRoute.query = { cluster: ['', 'cluster-b'] }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
	})

	it('does not update activeClusterURL when router.replace returns a navigation failure', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockReplace.mockResolvedValueOnce(new Error('Navigation aborted'))

		const { onHeaderClusterChange } = useClusterUrlSync()
		await onHeaderClusterChange('https://cluster-b.local')

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
	})

	it('preserves persisted activeClusterURL when availableClusters is empty and ?cluster= is absent', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([])
		appStore.activeClusterURL = 'https://cluster-b.local'
		mockRoute.query = {}

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
		expect(mockReplace).not.toHaveBeenCalled()
	})

	it('falls back to first available cluster in buildRouteWithCluster when activeClusterURL is null or stale', () => {
		const appStore = useAppStore()
		const { buildRouteWithCluster } = useClusterUrlSync()

		appStore.activeClusterURL = null
		expect(buildRouteWithCluster('/configuration/item')).toEqual({
			path: '/configuration/item',
			query: { cluster: 'cluster-a' }
		})

		appStore.activeClusterURL = 'https://removed-cluster.local'
		expect(buildRouteWithCluster('/configuration/item')).toEqual({
			path: '/configuration/item',
			query: { cluster: 'cluster-a' }
		})
	})

	it('updates route query before mutating activeClusterURL so remounts see clean query params', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://removed-cluster.local'
		mockRoute.query = { cluster: 'non-existent', host_ids: 'h1', name: 'router' }

		let activeClusterDuringReplace: string | null = null
		mockReplace.mockImplementationOnce(async ({ query }: { query: Record<string, any> }) => {
			activeClusterDuringReplace = appStore.activeClusterURL
			mockRoute.query = { ...query }
			return undefined
		})

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute()

		expect(activeClusterDuringReplace).toBe('https://removed-cluster.local')
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })
		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
	})

	it('does not mutate activeClusterURL when router.replace returns a navigation failure or throws in syncClusterFromRoute', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-b' }
		mockReplace.mockResolvedValueOnce(new Error('Navigation aborted'))

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')

		mockReplace.mockRejectedValueOnce(new Error('Navigation cancelled'))
		appStore.activeClusterURL = 'https://removed-cluster.local'
		mockRoute.query = {}
		await syncClusterFromRoute()

		expect(appStore.activeClusterURL).toBe('https://removed-cluster.local')
	})

	it('does not mutate activeClusterURL and drops pending sync if navigated into pipeline builder mid-await', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = {}

		let releaseReplace!: () => void
		mockReplace.mockImplementationOnce(async ({ query }: { query: Record<string, any> }) => {
			await new Promise<void>((resolve) => {
				releaseReplace = resolve
			})
			mockRoute.query = { ...query }
			return undefined
		})

		const { syncClusterFromRoute } = useClusterUrlSync()
		const first = syncClusterFromRoute({ readonly: true })
		const second = syncClusterFromRoute({ readonly: true })

		mockRoute.path = '/pipeline/pipe-1/builder/canvas-1'
		mockRoute.query = { cluster: 'cluster-b' }
		releaseReplace()
		await Promise.all([first, second])

		expect(mockReplace).toHaveBeenCalledTimes(1)
		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
	})
})
