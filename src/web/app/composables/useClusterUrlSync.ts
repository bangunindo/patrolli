// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import appHelper from '@/app/helpers/app.helper'
import {
	isClusterSelectionLocked,
	isPipelineBuilderPath,
	resolveValidCluster
} from '@/app/helpers/cluster.helper'
import { useAppStore } from '@/stores/app.store'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'

function getClusterQueryName(clusterUrl?: string | null): string | undefined {
	if (!clusterUrl) return undefined
	const name = appHelper.getClusterName(clusterUrl)
	return name || undefined
}

export function buildRouteWithCluster(
	path: string,
	extraQuery?: Record<string, string | undefined>
): { path: string; query?: LocationQueryRaw } {
	const query: LocationQueryRaw = {}

	if (extraQuery) {
		for (const [key, value] of Object.entries(extraQuery)) {
			if (value !== undefined && value !== '') {
				query[key] = value
			}
		}
	}

	if (query.cluster === undefined) {
		const clusterName = getClusterQueryName(appHelper.getDefaultClusterValue())
		if (clusterName) {
			query.cluster = clusterName
		}
	}

	return Object.keys(query).length > 0 ? { path, query } : { path }
}

export function useClusterUrlSync() {
	const route = useRoute()
	const router = useRouter()
	const appStore = useAppStore()
	const { activeClusterURL } = storeToRefs(appStore)

	const replaceClusterQuery = (clusterName: string) => {
		return router.replace({
			query: {
				...route.query,
				cluster: clusterName
			}
		})
	}

	let activeSyncPromise: Promise<void> | null = null
	let pendingSyncOptions: { readonly?: boolean } | null = null

	const runSyncClusterFromRoute = async (
		options: {
			readonly?: boolean
		} = {}
	): Promise<void> => {
		if (isPipelineBuilderPath(route.path)) {
			return
		}

		const available = appHelper.getBaseURLs()
		const rawQueryCluster = appHelper.normalizeClusterParam(route.query.cluster)

		if (available.length === 0) {
			return
		}

		const fallbackClusterUrl = resolveValidCluster(activeClusterURL.value, available)
		const isLocked = isClusterSelectionLocked(available, options.readonly)
		const resolvedQuery = rawQueryCluster
			? appHelper.resolveClusterValue(rawQueryCluster)
			: null
		const targetClusterUrl = isLocked ? fallbackClusterUrl : resolvedQuery || fallbackClusterUrl
		const targetClusterName = getClusterQueryName(targetClusterUrl)

		// Update URL before activeClusterURL so default.vue remount sees a clean query
		if (targetClusterName) {
			let failure: unknown
			if (rawQueryCluster && resolvedQuery !== targetClusterUrl) {
				failure = await router.replace({ query: { cluster: targetClusterName } })
			} else if (rawQueryCluster !== targetClusterName) {
				failure = await replaceClusterQuery(targetClusterName)
			}
			if (failure || isPipelineBuilderPath(route.path)) return
		}

		if (activeClusterURL.value !== targetClusterUrl) {
			activeClusterURL.value = targetClusterUrl
		}
	}

	const syncClusterFromRoute = async (
		options: {
			readonly?: boolean
		} = {}
	): Promise<void> => {
		if (activeSyncPromise) {
			pendingSyncOptions = {
				readonly: options.readonly ?? pendingSyncOptions?.readonly
			}
			return activeSyncPromise
		}

		activeSyncPromise = (async () => {
			let nextOptions: { readonly?: boolean } | null = options
			while (nextOptions) {
				const current = nextOptions
				nextOptions = null
				try {
					await runSyncClusterFromRoute(current)
				} catch {
					// Ignore transient router.replace errors during concurrent navigation
				}
				if (pendingSyncOptions) {
					if (isPipelineBuilderPath(route.path)) {
						pendingSyncOptions = null
						break
					}
					nextOptions = pendingSyncOptions
					pendingSyncOptions = null
				}
			}
		})().finally(() => {
			activeSyncPromise = null
		})

		return activeSyncPromise
	}

	const onHeaderClusterChange = async (newClusterUrl: string | null): Promise<void> => {
		while (activeSyncPromise) {
			await activeSyncPromise
		}
		const normalized = newClusterUrl || null
		if (!normalized) return
		const resolved = appHelper.resolveClusterValue(normalized)
		if (!resolved || resolved === activeClusterURL.value) return
		const clusterName = getClusterQueryName(resolved)
		if (!clusterName) return
		const nextQuery: LocationQueryRaw = { cluster: clusterName }

		// Update URL before activeClusterURL so default.vue remount sees a clean query
		try {
			const failure = await router.replace({ query: nextQuery })
			if (failure) return
		} catch {
			return
		}
		activeClusterURL.value = resolved
	}

	return {
		buildRouteWithCluster,
		syncClusterFromRoute,
		onHeaderClusterChange
	}
}
