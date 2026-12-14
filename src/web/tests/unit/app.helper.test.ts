// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import appHelper from '@/app/helpers/app.helper'
import { useAppStore } from '@/stores/app.store'

describe('appHelper.getDefaultClusterValue', () => {
	const clusters = [
		{ name: 'cluster-a', label: 'Cluster A', value: '/cluster-a', alias: 'cluster-a' },
		{ name: 'cluster-b', label: 'Cluster B', value: '/cluster-b', alias: 'cluster-b' }
	]

	beforeEach(() => {
		setActivePinia(createPinia())
		window.__APP_CONFIG__ = {}
	})

	it('returns activeClusterURL when it matches an available cluster', () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = '/cluster-b'

		expect(appHelper.getDefaultClusterValue()).toBe('/cluster-b')
	})

	it('falls back to first available cluster when activeClusterURL is stale', () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = '/stale-cluster'

		expect(appHelper.getDefaultClusterValue()).toBe('/cluster-a')
	})

	it('falls back to first available cluster when activeClusterURL is null', () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters(clusters)
		appStore.activeClusterURL = null

		expect(appHelper.getDefaultClusterValue()).toBe('/cluster-a')
	})

	it('returns activeClusterURL or undefined when availableClusters is empty', () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([])
		appStore.activeClusterURL = null
		expect(appHelper.getDefaultClusterValue()).toBeUndefined()

		appStore.activeClusterURL = '/cluster-a'
		expect(appHelper.getDefaultClusterValue()).toBe('/cluster-a')
	})
})
