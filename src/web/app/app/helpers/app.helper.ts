// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useAppStore } from '@/stores/app.store'
import { getActivePinia } from 'pinia'
import { formatClusterOptions } from '@/app/api/clusters.api'

const URL_PROTOCOL_RE = /^(https?|wss?):\/\//i

function encodeSinglePathSegment(segment: string): string {
	const cleaned = segment.replace(/^\/+|\/+$/g, '')
	if (!cleaned) return ''
	try {
		return encodeURIComponent(decodeURIComponent(cleaned))
	} catch {
		return encodeURIComponent(cleaned)
	}
}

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
	},

	resolveClusterBffPrefix(rawCluster?: string | (string | null)[] | null): string {
		const normalized = this.normalizeClusterParam(rawCluster)
		const fallback =
			normalized || this.getDefaultClusterValue() || this.getBaseURLs()[0]?.value || ''
		const trimmed = String(fallback).trim()
		if (!trimmed) return ''

		const clusters = this.getBaseURLs()
		const findCluster = (candidate: string) => {
			const noTrailing = candidate.replace(/\/+$/, '')
			const cleanKey = noTrailing.replace(/^\/+/, '')
			return clusters.find((c) => {
				const valueNoTrailing = c.value.replace(/\/+$/, '')
				return (
					c.name === candidate ||
					c.name === noTrailing ||
					c.name === cleanKey ||
					c.alias === candidate ||
					c.alias === noTrailing ||
					c.alias === cleanKey ||
					c.label === candidate ||
					c.label === noTrailing ||
					c.label === cleanKey ||
					c.value === candidate ||
					valueNoTrailing === noTrailing ||
					c.value === cleanKey
				)
			})
		}

		const formatMatchedCluster = (matched: ReturnType<typeof findCluster>): string => {
			if (!matched) return ''
			const valueNoTrailing = matched.value.replace(/\/+$/, '')
			const rawSegment = URL_PROTOCOL_RE.test(valueNoTrailing)
				? matched.name || matched.alias || ''
				: valueNoTrailing
			const encoded = encodeSinglePathSegment(rawSegment)
			return encoded ? `/${encoded}` : ''
		}

		const directMatch = findCluster(trimmed)
		if (directMatch) {
			return formatMatchedCluster(directMatch)
		}

		if (URL_PROTOCOL_RE.test(trimmed)) {
			try {
				const parsed = new URL(trimmed)
				const pathPart = parsed.pathname.replace(/^\/+|\/+$/g, '')
				if (!pathPart) return ''

				const matchedByPath = findCluster(pathPart)
				if (matchedByPath) {
					return formatMatchedCluster(matchedByPath)
				}

				const firstSegment = pathPart.split('/').find(Boolean) ?? ''
				const matchedByFirst = firstSegment ? findCluster(firstSegment) : undefined
				if (matchedByFirst) {
					return formatMatchedCluster(matchedByFirst)
				}

				const encoded = encodeSinglePathSegment(firstSegment)
				return encoded ? `/${encoded}` : ''
			} catch {
				return ''
			}
		}

		const firstSegment =
			trimmed
				.replace(/^\/+|\/+$/g, '')
				.split('/')
				.find(Boolean) ?? ''
		const encoded = encodeSinglePathSegment(firstSegment)
		return encoded ? `/${encoded}` : ''
	}
}
