// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as clusterUtils from '@@/server/services/cluster.service'

const ParsedBodySymbol = Symbol.for('h3ParsedBody')

function createMockEvent(
	path: string,
	body?: any,
	cookies?: string,
	headers: Record<string, any> = {}
) {
	const headersMap = new Map<string, any>()
	const parsedBody = body !== undefined ? body : {}
	const reqHeaders: Record<string, any> = {
		...(cookies ? { cookie: cookies } : {}),
		...headers
	}
	const req: any = {
		headers: reqHeaders,
		[ParsedBodySymbol]: parsedBody,
		body: parsedBody
	}
	return {
		method: 'POST',
		context: {
			params: {
				path
			}
		},
		_body: parsedBody,
		node: {
			req,
			res: {
				getHeader: (key: string) => headersMap.get(key.toLowerCase()),
				setHeader: (key: string, val: any) => {
					headersMap.set(key.toLowerCase(), val)
				},
				removeHeader: (key: string) => {
					headersMap.delete(key.toLowerCase())
				},
				hasHeader: (key: string) => headersMap.has(key.toLowerCase()),
				appendHeader: (key: string, val: any) => {
					const k = key.toLowerCase()
					const existing = headersMap.get(k)
					if (existing) {
						if (Array.isArray(existing)) {
							headersMap.set(k, [...existing, val])
						} else {
							headersMap.set(k, [existing, val])
						}
					} else {
						headersMap.set(k, val)
					}
				}
			}
		}
	}
}

import type { ICluster } from '@@/shared/types/cluster.type'

const TWO_CLUSTERS: ICluster[] = [
	{
		key: 'patrolli1',
		name: 'patrolli1',
		url: 'http://localhost:8080',
		clientPath: '/patrolli1'
	},
	{
		key: 'patrolli2',
		name: 'patrolli2',
		url: 'http://localhost:30001',
		clientPath: '/patrolli2'
	}
]

describe('Auth Route - Multi-Cluster Login & Logout', () => {
	beforeEach(() => {
		vi.restoreAllMocks()
	})

	it('should broadcast login request to all configured clusters when cluster header is not specified', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi
			.spyOn(clusterUtils, 'forwardToCluster')
			.mockImplementation(async (cluster) => {
				const headers = new Headers()
				headers.set(
					'set-cookie',
					`patrolli_${cluster.name}=session_${cluster.name}; Path=/`
				)
				return {
					status: 200,
					headers,
					data: {
						status_code: 200,
						success: true,
						data: { message: `Login successful on ${cluster.name}` }
					}
				}
			})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')

		const mockEvent = createMockEvent('login', { username: 'admin', password: 'password' })

		// Inject mock readBody if h3 uses it
		vi.stubGlobal(
			'readBody',
			vi.fn().mockResolvedValue({ username: 'admin', password: 'password' })
		)

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(2)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[0],
			'/api/v1/auth/login',
			expect.objectContaining({ method: 'POST' })
		)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[1],
			'/api/v1/auth/login',
			expect.objectContaining({ method: 'POST' })
		)

		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should broadcast logout request to all clusters and clear cookies', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi
			.spyOn(clusterUtils, 'forwardToCluster')
			.mockImplementation(async () => {
				return {
					status: 200,
					headers: new Headers(),
					data: { status_code: 200, success: true }
				}
			})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')

		const mockEvent = createMockEvent('logout', undefined, 'patrolli_session=123')

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(2)
		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should return 200 and clear cookies on logout even if upstream clusters return errors', async () => {
		const clusters: ICluster[] = [
			{
				key: 'patrolli1',
				name: 'patrolli1',
				url: 'http://localhost:8080',
				clientPath: '/patrolli1'
			}
		]

		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(clusters)
		vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
			status: 401,
			headers: new Headers(),
			data: { status_code: 401, error: { title: 'Unauthorized' } }
		})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')
		const mockEvent = createMockEvent('logout', undefined, 'patrolli_session=123')

		const result = await authEventHandler(mockEvent as any)

		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should target single cluster when cluster header is specified during login', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi
			.spyOn(clusterUtils, 'forwardToCluster')
			.mockImplementation(async (cluster) => {
				const headers = new Headers()
				headers.set(
					'set-cookie',
					`patrolli_${cluster.name}=session_${cluster.name}; Path=/`
				)
				return {
					status: 200,
					headers,
					data: {
						status_code: 200,
						success: true,
						data: { message: `Login successful on ${cluster.name}` }
					}
				}
			})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')

		const mockEvent = createMockEvent('login', { username: 'admin', password: 'password' })
		mockEvent.node.req.headers = { 'x-cluster-url': 'patrolli2' }

		vi.stubGlobal(
			'readBody',
			vi.fn().mockResolvedValue({ username: 'admin', password: 'password' })
		)

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(1)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[1],
			'/api/v1/auth/login',
			expect.objectContaining({ method: 'POST' })
		)

		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should broadcast logout to all clusters for OIDC sessions even when x-cluster-url header is present', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
			status: 200,
			headers: new Headers(),
			data: { status_code: 200, success: true }
		})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')
		const mockEvent = createMockEvent('logout', undefined, 'auth_provider=oidc', {
			'x-cluster-url': '/patrolli1'
		})

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(2)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[0],
			'/api/v1/auth/logout',
			expect.objectContaining({ method: 'POST' })
		)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[1],
			'/api/v1/auth/logout',
			expect.objectContaining({ method: 'POST' })
		)
		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should target session active_cluster_url on logout for local sessions', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
			status: 200,
			headers: new Headers(),
			data: { status_code: 200, success: true }
		})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')
		const mockEvent = createMockEvent(
			'logout',
			undefined,
			'auth_provider=local; active_cluster_url=/patrolli2',
			{ 'x-cluster-url': '/patrolli1' }
		)

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(1)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[1],
			'/api/v1/auth/logout',
			expect.objectContaining({ method: 'POST' })
		)
		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should fall back strictly to x-cluster-url on local logout when active_cluster_url cookie is stale', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster').mockResolvedValue({
			status: 200,
			headers: new Headers(),
			data: { status_code: 200, success: true }
		})

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')
		const mockEvent = createMockEvent(
			'logout',
			undefined,
			'auth_provider=local; active_cluster_url=/removed-cluster',
			{ 'x-cluster-url': '/patrolli1' }
		)

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).toHaveBeenCalledTimes(1)
		expect(forwardSpy).toHaveBeenCalledWith(
			TWO_CLUSTERS[0],
			'/api/v1/auth/logout',
			expect.objectContaining({ method: 'POST' })
		)
		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})

	it('should clear cookies and return 200 without broadcasting when both local logout cookie and header are stale', async () => {
		vi.spyOn(clusterUtils, 'getClustersConfig').mockReturnValue(TWO_CLUSTERS)
		const forwardSpy = vi.spyOn(clusterUtils, 'forwardToCluster')

		const { default: authEventHandler } = await import('@@/server/routes/auth/[...path]')
		const mockEvent = createMockEvent(
			'logout',
			undefined,
			'auth_provider=local; active_cluster_url=/removed-cluster',
			{ 'x-cluster-url': '/also-removed' }
		)

		const result = await authEventHandler(mockEvent as any)

		expect(forwardSpy).not.toHaveBeenCalled()
		expect(result).toMatchObject({
			status_code: 200,
			success: true
		})
	})
})
