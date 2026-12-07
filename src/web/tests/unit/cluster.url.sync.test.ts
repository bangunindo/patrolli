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
		await syncClusterFromRoute({ isInitial: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-b.local')
		expect(mockReplace).not.toHaveBeenCalled()
	})

	it('falls back to All Clusters and cleans invalid ?cluster= and stale filters from URL', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'non-existent', name: 'router', host_ids: 'h1' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: true })

		expect(appStore.activeClusterURL).toBeNull()
		expect(mockReplace).toHaveBeenCalledWith({
			query: {}
		})
		expect(appHelper.getClusterUrls('non-existent')).toBeUndefined()
		expect(appHelper.getClusterUrls('cluster-a')).toEqual(['https://cluster-a.local'])
	})

	it('syncs persisted activeClusterURL to URL on initial mount when ?cluster= is absent', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { name: 'router' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: true })

		expect(mockReplace).toHaveBeenCalledWith({
			query: { name: 'router', cluster: 'cluster-a' }
		})
	})

	it('resets activeClusterURL to null when ?cluster= is removed on non-initial navigation', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = {}

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: false })

		expect(appStore.activeClusterURL).toBeNull()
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

	it('clears all query params when header cluster is cleared to All Clusters', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://cluster-a.local'
		mockRoute.query = { cluster: 'cluster-a', name: 'router' }

		const { onHeaderClusterChange } = useClusterUrlSync()
		await onHeaderClusterChange(null)

		expect(mockReplace).toHaveBeenCalledWith({ query: {} })
		expect(appStore.activeClusterURL).toBeNull()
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
		await syncClusterFromRoute({ isInitial: true })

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
		await syncClusterFromRoute({ isInitial: false, readonly: true })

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
		await syncClusterFromRoute({ isInitial: false, readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockReplace).toHaveBeenCalledWith({
			query: { name: 'router', cluster: 'cluster-a' }
		})
	})

	it('canonicalizes non-canonical ?cluster= values to clusterName in multi-cluster mode while preserving other params', async () => {
		const appStore = useAppStore()
		mockRoute.query = { cluster: 'https://cluster-b.local', name: 'router', page: '2' }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: true })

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
		const first = syncClusterFromRoute({ isInitial: true })
		const second = syncClusterFromRoute({ isInitial: true })

		expect(mockReplace).toHaveBeenCalledTimes(1)
		releaseReplace()
		await Promise.all([first, second])

		expect(mockReplace).toHaveBeenCalledTimes(1)
		expect(mockRoute.query).toEqual({ name: 'router', cluster: 'cluster-a' })
	})

	it('preserves isInitial when coalescing concurrent syncClusterFromRoute calls', async () => {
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
		const first = syncClusterFromRoute({ isInitial: true })
		const second = syncClusterFromRoute({ isInitial: false })

		releaseReplace()
		await Promise.all([first, second])

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })
	})

	it('validates persisted activeClusterURL in readonly multi-cluster mode and falls back to default', async () => {
		const appStore = useAppStore()
		appStore.activeClusterURL = 'https://removed-cluster.local'
		mockRoute.query = {}

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: true, readonly: true })

		expect(appStore.activeClusterURL).toBe('https://cluster-a.local')
		expect(mockRoute.query).toEqual({ cluster: 'cluster-a' })
	})

	it('extracts first non-empty cluster value from array query parameters', async () => {
		const appStore = useAppStore()
		mockRoute.query = { cluster: ['', 'cluster-b'] }

		const { syncClusterFromRoute } = useClusterUrlSync()
		await syncClusterFromRoute({ isInitial: true })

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
})
