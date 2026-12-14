// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mockAxiosInstance = {
	get: vi.fn(),
	post: vi.fn(),
	put: vi.fn(),
	delete: vi.fn(),
	patch: vi.fn()
}

const mockCreateHTTPInstance = vi.fn((_cluster?: string) => mockAxiosInstance)

vi.mock('@/app/services/axios.service', () => ({
	createHTTPInstance: (cluster?: string) => mockCreateHTTPInstance(cluster)
}))

import { HttpService } from '@/app/services/http.service'
import { useAppStore } from '@/stores/app.store'

describe('HttpService cluster resolution', () => {
	const clusters = [
		{ name: 'cluster-a', label: 'Cluster A', value: '/cluster-a', alias: 'cluster-a' },
		{ name: 'cluster-b', label: 'Cluster B', value: '/cluster-b', alias: 'cluster-b' }
	]

	let service: HttpService

	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
		mockAxiosInstance.get.mockResolvedValue({ data: { success: true } })
		mockAxiosInstance.post.mockResolvedValue({ data: { success: true } })
		service = new HttpService()
	})

	it('uses explicit clusterURLs argument over store state', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = '/cluster-a'

		await service.get('/api/hosts', undefined, ['/cluster-b'])
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-b')

		await service.post('/api/users', { username: 'alice' }, undefined, [
			'/cluster-a',
			'/cluster-b'
		])
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-a,/cluster-b')
	})

	it('uses valid store.activeClusterURL when present in availableClusters', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = '/cluster-b'

		await service.get('/api/hosts')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-b')
	})

	it('falls back to first available cluster when store.activeClusterURL is null', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = null

		await service.get('/api/hosts')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-a')
	})

	it('falls back to first available cluster when store.activeClusterURL is stale', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = '/stale-cluster'

		await service.get('/api/hosts')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-a')
	})

	it('uses store.activeClusterURL when availableClusters is empty', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([])
		appStore.activeClusterURL = '/cluster-a'

		await service.get('/api/hosts')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith('/cluster-a')
	})

	it('passes undefined when both activeClusterURL and availableClusters are empty', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([])
		appStore.activeClusterURL = null

		await service.get('/api/clusters')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith(undefined)
	})

	it('passes undefined rather than stale activeClusterURL when availableClusters has no valid value', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([{ name: 'empty', label: 'Empty', value: '' }])
		appStore.activeClusterURL = '/stale-cluster'

		await service.get('/api/hosts')
		expect(mockCreateHTTPInstance).toHaveBeenCalledWith(undefined)
	})
})
