// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useAppStore } from '@/stores/app.store'
import { getActivePinia } from 'pinia'
import { formatClusterOptions } from '@/app/api/clusters.api'

export default {
	parseClustersFromSource() {
		const config = typeof window !== 'undefined' ? window.__APP_CONFIG__ : undefined
		const clusterKeys = config?.API_URLS

		if (!clusterKeys || !Array.isArray(clusterKeys) || clusterKeys.length === 0) {
			return []
		}

		try {
			return formatClusterOptions(clusterKeys)
		} catch (error) {
			console.error('Failed to parse cluster configuration:', error)
			return []
		}
	},

	getBaseURLs() {
		if (getActivePinia()) {
			try {
				const store = useAppStore()
				if (store?.availableClusters && store.availableClusters.length > 0) {
					return store.availableClusters
				}
			} catch {
				// Pinia store not initialized yet
			}
		}

		return this.parseClustersFromSource()
	},

	getDefaultClusterValue() {
		const clusters = this.getBaseURLs()
		if (clusters.length === 1 && clusters[0]?.value) {
			return clusters[0].value
		}
		let globalClusterURL: string | null | undefined = undefined
		if (getActivePinia()) {
			try {
				const store = useAppStore()
				globalClusterURL = store?.activeClusterURL
			} catch {
				// Pinia store not initialized yet
			}
		}
		const defaultURLs = globalClusterURL ?? clusters[0]?.value

		return defaultURLs
	},

	normalizeClusterParam(value?: string | (string | null)[] | null): string | undefined {
		if (value === undefined || value === null) return undefined
		if (Array.isArray(value)) {
			const first = value.find(
				(item): item is string => typeof item === 'string' && item.trim() !== ''
			)
			return first?.trim()
		}
		if (typeof value !== 'string') return undefined
		const trimmed = value.trim()
		return trimmed || undefined
	},

	getClusterName(clusterURL?: string | (string | null)[] | null) {
		const normalized = this.normalizeClusterParam(clusterURL)
		if (!normalized) return ''
		const clusters = this.getBaseURLs()
		const cleanKey = normalized.replace(/^\//, '')
		const matched = clusters.find(
			(c) =>
				c.value === normalized ||
				c.value === cleanKey ||
				c.name === normalized ||
				c.name === cleanKey ||
				c.alias === normalized ||
				c.alias === cleanKey
		)
		return matched?.name ?? matched?.label ?? cleanKey
	},

	resolveClusterValue(clusterName?: string | (string | null)[] | null): string | null {
		const normalized = this.normalizeClusterParam(clusterName)
		if (!normalized) return null
		const clusters = this.getBaseURLs()
		const cleanKey = normalized.replace(/^\//, '')
		const matched = clusters.find(
			(c) =>
				c.name === normalized ||
				c.name === cleanKey ||
				c.alias === normalized ||
				c.alias === cleanKey ||
				c.label === normalized ||
				c.label === cleanKey ||
				c.value === normalized ||
				c.value === cleanKey
		)
		return matched?.value ?? null
	},

	getClusterValue(clusterName?: string | (string | null)[] | null) {
		const normalized = this.normalizeClusterParam(clusterName)
		if (!normalized) return ''
		return this.resolveClusterValue(normalized) ?? normalized
	},

	getClusterUrls(clusterName?: string | (string | null)[] | null): string[] | undefined {
		const available = this.getBaseURLs()
		if (available.length > 0) {
			const resolved = this.resolveClusterValue(clusterName)
			return resolved ? [resolved] : undefined
		}
		const clusterUrl = this.getClusterValue(clusterName)
		return clusterUrl ? [clusterUrl] : undefined
	}
}
