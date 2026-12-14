// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import clustersApi from '@/app/api/clusters.api'
import { useAppStore } from '@/stores/app.store'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
;(globalThis as any).defineNuxtPlugin = (fn: any) => fn

const TWO_CLUSTER_RESPONSE = {
	status_code: 200,
	success: true,
	data: [
		{
			url: 'node-default',
			name: 'node-default',
			label: 'node-default',
			value: '/node-default'
		},
		{
			url: 'patrolli-cluster-01',
			name: 'patrolli-cluster-01',
			label: 'patrolli-cluster-01',
			value: '/patrolli-cluster-01'
		}
	]
}

describe('Cluster Client Plugin', () => {
	beforeEach(() => {
		localStorage.clear()
		setActivePinia(createPinia())
		window.__APP_CONFIG__ = {}
		vi.restoreAllMocks()
	})

	it('should fetch cluster list and store in window.__APP_CONFIG__.API_URLS and appStore', async () => {
		vi.spyOn(clustersApi, 'getClusters').mockResolvedValue(TWO_CLUSTER_RESPONSE)

		const appStore = useAppStore()
		appStore.activeClusterURL = '/stale-cluster'

		const { default: clusterPlugin } = await import('@/plugins/app-config.client')
		const nuxtAppMock = {} as any
		await (clusterPlugin as any)(nuxtAppMock)

		expect(window.__APP_CONFIG__.API_URLS).toEqual(['node-default', 'patrolli-cluster-01'])
		expect(appStore.availableClusters).toHaveLength(2)
		expect(appStore.activeClusterURL).toBe('/node-default')
	})

	it('should auto-select first cluster when activeClusterURL is initially empty across multiple clusters', async () => {
		vi.spyOn(clustersApi, 'getClusters').mockResolvedValue(TWO_CLUSTER_RESPONSE)

		const appStore = useAppStore()
		expect(appStore.activeClusterURL).toBeNull()

		const { default: clusterPlugin } = await import('@/plugins/app-config.client')
		await (clusterPlugin as any)({})

		expect(appStore.activeClusterURL).toBe('/node-default')
	})

	it('should auto-select activeClusterURL when only one cluster is available', async () => {
		vi.spyOn(clustersApi, 'getClusters').mockResolvedValue({
			status_code: 200,
			success: true,
			data: [
				{
					url: 'patrolli-cluster-01',
					name: 'patrolli-cluster-01',
					label: 'patrolli-cluster-01',
					value: '/patrolli-cluster-01'
				}
			]
		})

		const appStore = useAppStore()
		const { default: clusterPlugin } = await import('@/plugins/app-config.client')
		await (clusterPlugin as any)({})

		expect(window.__APP_CONFIG__.API_URLS).toEqual(['patrolli-cluster-01'])
		expect(appStore.activeClusterURL).toBe('/patrolli-cluster-01')
	})

	it('should preserve existing availableClusters and activeClusterURL when GET /api/clusters fails transiently', async () => {
		vi.spyOn(clustersApi, 'getClusters').mockResolvedValue(undefined)

		const appStore = useAppStore()
		appStore.setAvailableClusters([
			{
				alias: 'patrolli-cluster-01',
				name: 'patrolli-cluster-01',
				label: 'patrolli-cluster-01',
				value: '/patrolli-cluster-01'
			}
		])
		appStore.activeClusterURL = '/patrolli-cluster-01'
		window.__APP_CONFIG__ = { API_URLS: ['patrolli-cluster-01'] }

		const { default: clusterPlugin } = await import('@/plugins/app-config.client')
		await (clusterPlugin as any)({})

		expect(window.__APP_CONFIG__.API_URLS).toEqual(['patrolli-cluster-01'])
		expect(appStore.availableClusters).toHaveLength(1)
		expect(appStore.activeClusterURL).toBe('/patrolli-cluster-01')
	})
})
