// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import authApi from '@/app/api/auth.api'
import clustersApi, { formatClusterOptions } from '@/app/api/clusters.api'
import {
	clearAuthSyncMeta,
	type IAuthSyncMeta,
	readAuthSyncMeta,
	writeAuthSyncMeta
} from '@/app/helpers/auth-sync.helper'
import cookieHelper from '@/app/helpers/cookie.helper'
import { useAppStore } from '@/stores/app.store'
import type { AuthProvider, IAuthUser, ILoginBody } from '@@/shared/types/auth.type'
import { normalizeAuthProvider } from '@@/shared/utils/auth'
import { buildLoginRedirectRoute, isAccountPath } from '@@/shared/utils/redirect'

const PREFLIGHT_REFRESH_LEEWAY_MS = 30 * 1000
export const AUTH_REFRESH_LOCK_NAME = 'patrolli-auth-refresh'

export const useAuthStore = defineStore(
	'auth',
	() => {
		let activeRefreshPromise: Promise<boolean> | null = null
		let activeUserFetchPromise: Promise<IAuthUser | null> | null = null
		let activeLogoutPromise: Promise<void> | null = null
		const getAuthCookie = () => {
			if (typeof useCookie === 'function') {
				return useCookie<boolean>('is_authenticated', {
					default: () => false,
					sameSite: 'lax',
					path: '/'
				})
			}
			const val = cookieHelper.get('is_authenticated') === 'true'
			return ref(val)
		}

		const initialSyncMeta = readAuthSyncMeta()
		const authCookie = getAuthCookie()
		const authenticated = ref(Boolean(authCookie.value))
		const authProvider = ref<AuthProvider | null>(null)
		const isClusterReadonly = computed(() => authProvider.value === 'local')
		const user = ref<IAuthUser | null>(null)
		const userMenus = ref()
		const error = ref<string | null>(null)
		const lastRefreshedAt = ref<number>(initialSyncMeta.lastRefreshedAt ?? Date.now())
		const tokenExpiresAt = ref<number | null>(initialSyncMeta.tokenExpiresAt)

		function hasActiveSession(): boolean {
			return (
				authenticated.value ||
				Boolean(authCookie.value) ||
				cookieHelper.get('is_authenticated') === 'true'
			)
		}

		function isAccessTokenExpiringSoon(leewayMs = PREFLIGHT_REFRESH_LEEWAY_MS): boolean {
			const expAt = readAuthSyncMeta().tokenExpiresAt ?? tokenExpiresAt.value
			if (expAt === null) return false
			return Date.now() >= expAt - leewayMs
		}

		function isSessionInvalidError(err: any): boolean {
			const status = err?.status ?? err?.response?.status
			return (
				status === 401 ||
				status === 403 ||
				err?.data?.is_session_invalid === true ||
				err?.data?.data?.error === 'invalid_grant'
			)
		}

		function resetAuthState() {
			authenticated.value = false
			authCookie.value = false
			authProvider.value = null
			tokenExpiresAt.value = null
		}

		function updateTokenTiming(options: {
			expiresIn?: number
			updateRefreshedAt?: boolean
			fallbackToStoredExpiry?: boolean
		}) {
			const now = Date.now()
			let nextExpiresAt: number | undefined
			if (
				typeof options.expiresIn === 'number' &&
				Number.isFinite(options.expiresIn) &&
				options.expiresIn > 0
			) {
				nextExpiresAt = now + options.expiresIn * 1000
				tokenExpiresAt.value = nextExpiresAt
			} else if (options.fallbackToStoredExpiry) {
				const storedExp = readAuthSyncMeta().tokenExpiresAt
				if (storedExp !== null) {
					tokenExpiresAt.value = storedExp
				}
			}

			let nextRefreshedAt: number | undefined
			if (options.updateRefreshedAt) {
				nextRefreshedAt = now
				lastRefreshedAt.value = nextRefreshedAt
			}

			if (nextExpiresAt !== undefined || nextRefreshedAt !== undefined) {
				writeAuthSyncMeta({
					...(nextExpiresAt !== undefined ? { tokenExpiresAt: nextExpiresAt } : {}),
					...(nextRefreshedAt !== undefined ? { lastRefreshedAt: nextRefreshedAt } : {})
				})
			}
		}

		function applyAuthenticatedSession(options: {
			user?: IAuthUser | null
			provider?: AuthProvider | 'keycloak' | null
			expiresIn?: number
			updateRefreshedAt?: boolean
		}) {
			authenticated.value = true
			authCookie.value = true
			if (options.user !== undefined) {
				user.value = options.user
			}
			const normalizedProvider = normalizeAuthProvider(options.provider)
			if (normalizedProvider) {
				authProvider.value = normalizedProvider
			}
			updateTokenTiming({
				expiresIn: options.expiresIn,
				updateRefreshedAt: options.updateRefreshedAt,
				fallbackToStoredExpiry: true
			})
		}

		function syncTokenExpiryFromSeconds(expiresIn: number) {
			if (!Number.isFinite(expiresIn) || expiresIn <= 0) return
			updateTokenTiming({ expiresIn, updateRefreshedAt: true })
		}

		function applyRemoteTokenUpdate(meta: IAuthSyncMeta) {
			if (meta.tokenExpiresAt !== null) {
				tokenExpiresAt.value = meta.tokenExpiresAt
			}
			if (meta.lastRefreshedAt !== null) {
				lastRefreshedAt.value = meta.lastRefreshedAt
			}
		}

		function clearLocalSessionState() {
			resetAuthState()
			user.value = null
			userMenus.value = null

			if (typeof window !== 'undefined' && window.__APP_CONFIG__) {
				window.__APP_CONFIG__ = {
					...window.__APP_CONFIG__,
					API_URLS: []
				}
			}

			try {
				const appStore = useAppStore()
				appStore.notificationItems = []
				appStore.activeClusterURL = null
				appStore.setAvailableClusters([])
			} catch {
				// ignore
			}
		}

		async function handleRemoteLogout() {
			if (!hasActiveSession()) return
			clearLocalSessionState()
			if (typeof navigateTo === 'function') {
				await navigateTo('/account/login')
			}
		}

		async function fetchCurrentUser(): Promise<IAuthUser | null> {
			if (activeUserFetchPromise) return activeUserFetchPromise

			activeUserFetchPromise = (async () => {
				try {
					const response = await authApi.me()
					if (response?.success && response.data?.user) {
						applyAuthenticatedSession({
							user: response.data.user,
							provider: response.data.auth_provider,
							expiresIn: response.data.expires_in
						})
						return user.value
					}
					return null
				} catch (err: any) {
					if (isSessionInvalidError(err) && hasActiveSession()) {
						await logout({ preserveRedirect: true })
					}
					return null
				} finally {
					activeUserFetchPromise = null
				}
			})()

			return activeUserFetchPromise
		}

		async function ensureCurrentUser(): Promise<IAuthUser | null> {
			if (!hasActiveSession()) return null
			if (user.value) return user.value
			return fetchCurrentUser()
		}

		async function login(payload: ILoginBody, clusterURL?: string) {
			try {
				const clusterURLs = clusterURL ? [clusterURL] : undefined
				const response = await authApi.login(payload, clusterURLs)
				if (response && response.success) {
					applyAuthenticatedSession({
						user: response.data?.user,
						provider: response.data?.auth_provider ?? 'local',
						expiresIn: response.data?.expires_in,
						updateRefreshedAt: true
					})

					if (!response.data?.user) {
						await fetchCurrentUser()
					}

					if (clusterURL) {
						try {
							const appStore = useAppStore()
							appStore.activeClusterURL = clusterURL
						} catch {
							// App store not initialized
						}
					}

					await refreshUserClusters()

					return response
				} else {
					resetAuthState()
					throw new Error('Login failed')
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to login'
				resetAuthState()
				throw err
			}
		}

		async function refreshAccessToken(options?: {
			skipIfFresh?: boolean
			skipIfRefreshedWithinMs?: number
		}): Promise<boolean> {
			if (activeRefreshPromise) {
				return activeRefreshPromise
			}

			activeRefreshPromise = (async () => {
				const runRefresh = async (): Promise<boolean> => {
					const syncMeta = readAuthSyncMeta()
					const storedExp = syncMeta.tokenExpiresAt
					const storedRefreshedAt = syncMeta.lastRefreshedAt

					if (
						options?.skipIfRefreshedWithinMs &&
						storedRefreshedAt !== null &&
						Date.now() - storedRefreshedAt < options.skipIfRefreshedWithinMs
					) {
						if (storedExp !== null) {
							tokenExpiresAt.value = storedExp
						}
						lastRefreshedAt.value = storedRefreshedAt
						return true
					}

					if (options?.skipIfFresh) {
						if (
							storedExp !== null &&
							Date.now() < storedExp - PREFLIGHT_REFRESH_LEEWAY_MS
						) {
							tokenExpiresAt.value = storedExp
							lastRefreshedAt.value = storedRefreshedAt ?? Date.now()
							return true
						}
					}

					const response = await authApi.refreshToken()

					if (response && response.success) {
						applyAuthenticatedSession({
							user: response.data?.user,
							provider: response.data?.auth_provider ?? authProvider.value,
							expiresIn: response.data?.expires_in,
							updateRefreshedAt: true
						})
						return true
					}

					return false
				}

				try {
					const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
					return typeof locks?.request === 'function'
						? await locks.request(AUTH_REFRESH_LOCK_NAME, () => runRefresh())
						: await runRefresh()
				} catch (err: any) {
					console.error('Failed to refresh token in Nitro:', err)
					if (isSessionInvalidError(err)) {
						await logout({ preserveRedirect: true })
					}
					return false
				} finally {
					activeRefreshPromise = null
				}
			})()

			return activeRefreshPromise
		}

		async function ensureValidAccessToken(): Promise<boolean> {
			if (!hasActiveSession()) return false
			if (!isAccessTokenExpiringSoon()) return true
			return refreshAccessToken({ skipIfFresh: true })
		}

		async function logout(options?: { preserveRedirect?: boolean }) {
			if (activeLogoutPromise) {
				return activeLogoutPromise
			}

			let currentFullPath: string | undefined
			if (options?.preserveRedirect && typeof window !== 'undefined') {
				const { pathname, search, hash } = window.location
				if (isAccountPath(pathname)) {
					const existingRedirect = new URLSearchParams(search).get('redirect')
					currentFullPath = existingRedirect || undefined
				} else {
					currentFullPath = `${pathname}${search}${hash}`
				}
			}

			activeLogoutPromise = (async () => {
				try {
					await authApi.logout()
				} catch (err) {
					console.error(err)
				} finally {
					cookieHelper.clearAll()
					clearAuthSyncMeta()
					clearLocalSessionState()

					if (typeof navigateTo === 'function') {
						await navigateTo(
							currentFullPath
								? buildLoginRedirectRoute(currentFullPath)
								: '/account/login'
						)
					}
					activeLogoutPromise = null
				}
			})()

			return activeLogoutPromise
		}

		async function refreshUserClusters() {
			try {
				const response = await clustersApi.getClusters()
				if (response) {
					const rawItems = Array.isArray(response?.data)
						? response.data
						: Array.isArray(response)
							? response
							: null
					if (!rawItems) return

					const formatted = formatClusterOptions(rawItems)

					if (typeof window !== 'undefined') {
						window.__APP_CONFIG__ = {
							...window.__APP_CONFIG__,
							API_URLS: formatted.map((c) => c.name)
						}
					}

					try {
						const appStore = useAppStore()
						appStore.setAvailableClusters(formatted)

						if (formatted.length === 1 && formatted[0]?.value) {
							appStore.activeClusterURL = formatted[0].value
						} else if (appStore.activeClusterURL) {
							const valid = formatted.some(
								(c: any) => c.value === appStore.activeClusterURL
							)
							if (!valid) {
								appStore.activeClusterURL = null
							}
						}
					} catch {
						// App store not ready yet
					}
				}
			} catch (err) {
				console.error('Failed to refresh user clusters:', err)
			}
		}

		return {
			authenticated,
			authProvider,
			isClusterReadonly,
			user,
			userMenus,
			error,
			lastRefreshedAt,
			tokenExpiresAt,

			hasActiveSession,
			isAccessTokenExpiringSoon,
			ensureValidAccessToken,
			syncTokenExpiryFromSeconds,
			applyRemoteTokenUpdate,
			handleRemoteLogout,
			login,
			fetchCurrentUser,
			ensureCurrentUser,
			refreshAccessToken,
			refreshUserClusters,
			logout
		}
	},
	{
		persist: {
			omit: ['user', 'tokenExpiresAt', 'lastRefreshedAt'],
			afterHydrate: (ctx) => {
				ctx.store.authProvider = normalizeAuthProvider(ctx.store.authProvider)
			}
		}
	}
)
