// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import appHelper from '@/app/helpers/app.helper'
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
	const appStore = useAppStore()
	const query: LocationQueryRaw = {}

	if (extraQuery) {
		for (const [key, value] of Object.entries(extraQuery)) {
			if (value !== undefined && value !== '') {
				query[key] = value
			}
		}
	}

	if (query.cluster === undefined) {
		const clusterName = getClusterQueryName(appStore.activeClusterURL)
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

	const clearInvalidClusterQuery = async () => {
		if (Object.keys(route.query).length === 0) return
		await router.replace({ query: {} })
	}

	const replaceClusterQuery = async (clusterName: string) => {
		await router.replace({
			query: {
				...route.query,
				cluster: clusterName
			}
		})
	}

	let activeSyncPromise: Promise<void> | null = null
	let pendingSyncOptions: { isInitial?: boolean; readonly?: boolean } | null = null

	const runSyncClusterFromRoute = async (
		options: {
			isInitial?: boolean
			readonly?: boolean
		} = {}
	): Promise<void> => {
		const available = appHelper.getBaseURLs()
		const rawQueryCluster = appHelper.normalizeClusterParam(route.query.cluster)

		if (available.length === 0) {
			if (!rawQueryCluster && !options.readonly) {
				activeClusterURL.value = null
			}
			return
		}

		const validValues = available.map((c) => c.value)
		const isSingleCluster = available.length === 1 && Boolean(available[0]?.value)
		if (isSingleCluster || options.readonly) {
			const validatedActive =
				activeClusterURL.value && validValues.includes(activeClusterURL.value)
					? activeClusterURL.value
					: null
			const lockedClusterUrl = isSingleCluster
				? available[0].value
				: validatedActive || available[0]?.value || null

			if (activeClusterURL.value !== lockedClusterUrl) {
				activeClusterURL.value = lockedClusterUrl
			}

			const lockedClusterName = lockedClusterUrl
				? appHelper.getClusterName(lockedClusterUrl)
				: undefined
			if (!lockedClusterName) return

			if (!rawQueryCluster) {
				await replaceClusterQuery(lockedClusterName)
				return
			}

			const resolvedQuery = appHelper.resolveClusterValue(rawQueryCluster)
			if (resolvedQuery !== lockedClusterUrl) {
				await router.replace({ query: { cluster: lockedClusterName } })
				return
			}

			if (rawQueryCluster !== lockedClusterName) {
				await replaceClusterQuery(lockedClusterName)
			}
			return
		}

		if (rawQueryCluster) {
			const resolved = appHelper.resolveClusterValue(rawQueryCluster)
			if (resolved) {
				if (activeClusterURL.value !== resolved) {
					activeClusterURL.value = resolved
				}
				const canonicalName = appHelper.getClusterName(resolved)
				if (canonicalName && rawQueryCluster !== canonicalName) {
					await replaceClusterQuery(canonicalName)
				}
			} else {
				activeClusterURL.value = null
				await clearInvalidClusterQuery()
			}
			return
		}

		if (options.isInitial) {
			if (activeClusterURL.value && validValues.includes(activeClusterURL.value)) {
				const clusterName = appHelper.getClusterName(activeClusterURL.value)
				if (clusterName) {
					await replaceClusterQuery(clusterName)
				}
			} else if (activeClusterURL.value) {
				activeClusterURL.value = null
			}
			return
		}

		if (activeClusterURL.value !== null) {
			activeClusterURL.value = null
		}
	}

	const syncClusterFromRoute = async (
		options: {
			isInitial?: boolean
			readonly?: boolean
		} = {}
	): Promise<void> => {
		if (activeSyncPromise) {
			pendingSyncOptions = {
				isInitial: Boolean(pendingSyncOptions?.isInitial || options.isInitial),
				readonly: options.readonly ?? pendingSyncOptions?.readonly
			}
			return activeSyncPromise
		}

		activeSyncPromise = (async () => {
			let nextOptions: { isInitial?: boolean; readonly?: boolean } | null = options
			while (nextOptions) {
				const current = nextOptions
				nextOptions = null
				try {
					await runSyncClusterFromRoute(current)
				} catch {
					// Ignore transient router.replace errors during concurrent navigation
				}
				if (pendingSyncOptions) {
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
		if (normalized === activeClusterURL.value) return
		const clusterName = normalized ? appHelper.getClusterName(normalized) : undefined
		const nextQuery: LocationQueryRaw = clusterName ? { cluster: clusterName } : {}

		// Update URL before activeClusterURL so default.vue remount sees a clean query
		try {
			const failure = await router.replace({ query: nextQuery })
			if (failure) return
		} catch {
			return
		}
		activeClusterURL.value = normalized
	}

	return {
		buildRouteWithCluster,
		syncClusterFromRoute,
		onHeaderClusterChange
	}
}
