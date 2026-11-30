// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { handleGetClusters } from '@@/server/modules/clusters/clusters.controller'
import * as authRefreshService from '@@/server/services/auth-refresh.service'
import { verifyUserClusterAccessWithStatus } from '@@/server/services/cluster-access.service'
import * as clusterService from '@@/server/services/cluster.service'
import * as authCookies from '@@/server/utils/auth-cookies'
import appHelper from '@/app/helpers/app.helper'
import { useAppStore } from '@/stores/app.store'

vi.mock('@@/server/services/cluster.service', () => ({
	getClustersConfig: vi.fn(),
	forwardToCluster: vi.fn()
}))

vi.mock('@@/server/services/auth-refresh.service', () => ({
	performTokenRefresh: vi.fn()
}))

vi.mock('@@/server/utils/auth-cookies', () => ({
	clearAuthCookies: vi.fn(),
	setAuthCookies: vi.fn(),
	getAuthCookies: vi.fn(),
	isJwtExpired: vi.fn()
}))

describe('Cluster Access Verification Feature', () => {
	const mockEvent = {} as any

	function createMockClusterEvent(reqHeaders: Record<string, string> = {}) {
		const resHeaders = new Map<string, string>()
		return {
			path: '/api/clusters',
			node: {
				req: { url: '/api/clusters', headers: reqHeaders },
				res: {
					statusCode: 200,
					getHeader: (key: string) => resHeaders.get(key.toLowerCase()),
					setHeader: (key: string, value: string) =>
						resHeaders.set(key.toLowerCase(), value)
				}
			}
		} as any
	}

	beforeEach(() => {
		vi.clearAllMocks()
		setActivePinia(createPinia())
		if (typeof window !== 'undefined') {
			delete window.__APP_CONFIG__
		}
	})

	describe('verifyUserClusterAccessWithStatus service', () => {
		it('should return empty list when accessToken is missing', async () => {
			const result = await verifyUserClusterAccessWithStatus(mockEvent, '')

			expect(result).toEqual({
				clusters: [],
				sawUnauthorized: false,
				allUnauthorized: false,
				hadTransientError: false
			})
		})

		it('should return empty list when no clusters configured', async () => {
			vi.mocked(clusterService.getClustersConfig).mockReturnValueOnce([])

			const result = await verifyUserClusterAccessWithStatus(mockEvent, 'valid-token')

			expect(result).toEqual({
				clusters: [],
				sawUnauthorized: false,
				allUnauthorized: false,
				hadTransientError: false
			})
		})

		it('should query /api/v1/nodes on all clusters and filter only clusters returning HTTP 200', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				},
				{
					key: 'patrolli1',
					name: 'patrolli1',
					url: 'http://patrolli1:8080',
					clientPath: '/patrolli1'
				},
				{
					key: 'patrolli2',
					name: 'patrolli2',
					url: 'http://patrolli2:8080',
					clientPath: '/patrolli2'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)

			vi.mocked(clusterService.forwardToCluster).mockImplementation(async (cluster: any) => {
				if (cluster.name === 'patrolli') {
					return { status: 200, headers: new Headers(), data: { nodes: [] } }
				}
				if (cluster.name === 'patrolli1') {
					return { status: 401, headers: new Headers(), data: { error: 'Unauthorized' } }
				}
				throw new Error('Connection refused')
			})

			const result = await verifyUserClusterAccessWithStatus(mockEvent, 'token-123')

			expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(3)
			expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
				mockClusters[0],
				'/api/v1/nodes',
				{
					method: 'GET',
					headers: {
						authorization: 'Bearer token-123'
					}
				}
			)

			expect(result.sawUnauthorized).toBe(true)
			expect(result.allUnauthorized).toBe(false)
			expect(result.clusters).toHaveLength(1)
			expect(result.clusters[0]).toEqual({
				key: 'patrolli',
				name: 'patrolli',
				url: '/patrolli',
				clientPath: '/patrolli',
				label: 'patrolli',
				value: '/patrolli'
			})
		})
	})

	describe('appHelper.getBaseURLs integration', () => {
		it('should return cluster items from Pinia appStore when availableClusters is populated', () => {
			const appStore = useAppStore()
			appStore.setAvailableClusters([
				{
					alias: 'cluster-alpha',
					name: 'cluster-alpha',
					label: 'cluster-alpha',
					value: '/cluster-alpha'
				}
			])

			const urls = appHelper.getBaseURLs()

			expect(urls).toEqual([
				{
					alias: 'cluster-alpha',
					name: 'cluster-alpha',
					label: 'cluster-alpha',
					value: '/cluster-alpha'
				}
			])
		})

		it('should fallback to window.__APP_CONFIG__ when store has no clusters', () => {
			const appStore = useAppStore()
			appStore.setAvailableClusters([])
			window.__APP_CONFIG__ = { API_URLS: ['cluster-beta'] }

			const urls = appHelper.getBaseURLs()

			expect(urls).toEqual([
				{
					alias: 'cluster-beta',
					name: 'cluster-beta',
					label: 'cluster-beta',
					value: 'cluster-beta'
				}
			])
		})
	})

	describe('handleGetClusters live verification and transparent refresh', () => {
		it('should ignore user_clusters cookie and always verify cluster access live', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'valid-token',
				refresh_token: undefined,
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(false)
			vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
				status: 200,
				headers: new Headers(),
				data: { nodes: [] }
			})

			const spoofedCookie = encodeURIComponent(
				JSON.stringify([{ key: 'spoofed', name: 'spoofed', value: '/spoofed' }])
			)
			const event = createMockClusterEvent({ cookie: `user_clusters=${spoofedCookie}` })

			const res = await handleGetClusters(event)

			expect(event.node.res.getHeader('cache-control')).toBe('private, no-store')
			expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(1)
			expect(res.success).toBe(true)
			expect(res.data).toEqual([
				{
					key: 'patrolli',
					name: 'patrolli',
					url: '/patrolli',
					clientPath: '/patrolli',
					label: 'patrolli',
					value: '/patrolli'
				}
			])
		})

		it('should refresh expired access_token via performTokenRefresh before verifying cluster access', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'expired-token',
				refresh_token: 'valid-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(true)
			vi.mocked(authRefreshService.performTokenRefresh).mockResolvedValueOnce({
				ok: true,
				status: 200,
				isSessionInvalid: false,
				tokens: { access_token: 'fresh-token-abc' }
			})
			vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
				status: 200,
				headers: new Headers(),
				data: { nodes: [] }
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authRefreshService.performTokenRefresh).toHaveBeenCalledWith(event, {
				refreshToken: 'valid-rt',
				authProvider: 'local',
				clusterHeader: '/patrolli'
			})
			expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
				mockClusters[0],
				'/api/v1/nodes',
				{
					method: 'GET',
					headers: {
						authorization: 'Bearer fresh-token-abc'
					}
				}
			)
			expect(res.success).toBe(true)
			expect(res.data).toHaveLength(1)
		})

		it('should return 401 and fail-closed when missing access_token refresh fails with isSessionInvalid', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: undefined,
				refresh_token: 'revoked-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authRefreshService.performTokenRefresh).mockResolvedValueOnce({
				ok: false,
				status: 401,
				isSessionInvalid: true
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(event)
			expect(event.node.res.statusCode).toBe(401)
			expect(res).toMatchObject({
				status_code: 401,
				success: false,
				is_session_invalid: true,
				data: []
			})
		})

		it('should return 502 without clearing cookies when pre-check refresh hits a transient error', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: undefined,
				refresh_token: 'valid-rt',
				id_token: undefined,
				auth_provider: 'oidc',
				is_authenticated: true,
				active_cluster_url: null
			})
			vi.mocked(authRefreshService.performTokenRefresh).mockResolvedValueOnce({
				ok: false,
				status: 502,
				isSessionInvalid: false
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authCookies.clearAuthCookies).not.toHaveBeenCalled()
			expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
			expect(event.node.res.statusCode).toBe(502)
			expect(res).toMatchObject({
				status_code: 502,
				success: false,
				data: []
			})
		})

		it('should return 503 without clearing cookies when cluster probes fail with transient upstream errors', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'valid-token',
				refresh_token: 'valid-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(false)
			vi.mocked(clusterService.forwardToCluster).mockRejectedValueOnce(
				new Error('ECONNREFUSED')
			)

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authCookies.clearAuthCookies).not.toHaveBeenCalled()
			expect(event.node.res.statusCode).toBe(503)
			expect(res).toMatchObject({
				status_code: 503,
				success: false,
				data: []
			})
		})

		it('should transparently refresh when cluster access check returns 401 for an unexpired token', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'revoked-token',
				refresh_token: 'valid-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(false)
			vi.mocked(clusterService.forwardToCluster)
				.mockResolvedValueOnce({
					status: 401,
					headers: new Headers(),
					data: { error: 'Unauthorized' }
				})
				.mockResolvedValueOnce({
					status: 200,
					headers: new Headers(),
					data: { nodes: [] }
				})
			vi.mocked(authRefreshService.performTokenRefresh).mockResolvedValueOnce({
				ok: true,
				status: 200,
				isSessionInvalid: false,
				tokens: { access_token: 'fresh-token-401' }
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authRefreshService.performTokenRefresh).toHaveBeenCalledTimes(1)
			expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(2)
			expect(res.success).toBe(true)
			expect(res.data).toHaveLength(1)
		})

		it('should not refresh and fail-closed with empty list when cluster access check returns 403 without any 401', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'valid-token-no-access',
				refresh_token: 'valid-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(false)
			vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
				status: 403,
				headers: new Headers(),
				data: { error: 'Forbidden' }
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authRefreshService.performTokenRefresh).not.toHaveBeenCalled()
			expect(clusterService.forwardToCluster).toHaveBeenCalledTimes(1)
			expect(authCookies.clearAuthCookies).not.toHaveBeenCalled()
			expect(res.success).toBe(true)
			expect(res.data).toEqual([])
		})

		it('should return 401 and clear auth cookies when all clusters return 401 even after refresh fails', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'revoked-token',
				refresh_token: 'revoked-rt',
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(false)
			vi.mocked(clusterService.forwardToCluster).mockResolvedValueOnce({
				status: 401,
				headers: new Headers(),
				data: { error: 'Unauthorized' }
			})
			vi.mocked(authRefreshService.performTokenRefresh).mockResolvedValueOnce({
				ok: false,
				status: 401,
				isSessionInvalid: true
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(event)
			expect(event.node.res.statusCode).toBe(401)
			expect(res).toMatchObject({
				status_code: 401,
				success: false,
				is_session_invalid: true,
				data: []
			})
		})

		it('should return configured cluster list when unauthenticated for the login page', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: undefined,
				refresh_token: undefined,
				id_token: undefined,
				auth_provider: null,
				is_authenticated: false,
				active_cluster_url: null
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
			expect(res.success).toBe(true)
			expect(res.data).toHaveLength(1)
			expect(res.data[0]?.name).toBe('patrolli')
		})

		it('should return 401 and clear cookies without probing upstream when access_token is expired and refresh_token is missing', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: 'expired-jwt-token',
				refresh_token: undefined,
				id_token: undefined,
				auth_provider: 'local',
				is_authenticated: true,
				active_cluster_url: '/patrolli'
			})
			vi.mocked(authCookies.isJwtExpired).mockReturnValueOnce(true)

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
			expect(authRefreshService.performTokenRefresh).not.toHaveBeenCalled()
			expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(event)
			expect(event.node.res.statusCode).toBe(401)
			expect(res).toMatchObject({
				status_code: 401,
				success: false,
				is_session_invalid: true,
				data: []
			})
		})

		it('should return 401 and clear cookies when is_authenticated is true but access_token and refresh_token are missing', async () => {
			const mockClusters = [
				{
					key: 'patrolli',
					name: 'patrolli',
					url: 'http://patrolli:8080',
					clientPath: '/patrolli'
				}
			]
			vi.mocked(clusterService.getClustersConfig).mockReturnValue(mockClusters as any)
			vi.mocked(authCookies.getAuthCookies).mockReturnValueOnce({
				access_token: undefined,
				refresh_token: undefined,
				id_token: undefined,
				auth_provider: null,
				is_authenticated: true,
				active_cluster_url: null
			})

			const event = createMockClusterEvent()

			const res = await handleGetClusters(event)

			expect(event.node.res.getHeader('cache-control')).toBe('private, no-store')
			expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(event)
			expect(event.node.res.statusCode).toBe(401)
			expect(res).toMatchObject({
				status_code: 401,
				success: false,
				is_session_invalid: true,
				data: []
			})
		})
	})
})
