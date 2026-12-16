// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import usersBulkDeleteHandler from '@@/server/api/users/bulk-delete.post'
import usersBulkUpdateHandler from '@@/server/api/users/bulk-update.post'
import * as clusterService from '@@/server/services/cluster.service'
import * as h3 from 'h3'

vi.mock('@@/server/services/cluster.service', async () => {
	const actual = await vi.importActual<typeof import('@@/server/services/cluster.service')>(
		'@@/server/services/cluster.service'
	)
	return {
		...actual,
		getClustersConfig: vi.fn(),
		forwardToCluster: vi.fn()
	}
})

vi.mock('@@/server/services/auth-refresh.service', () => ({
	resolveEffectiveRequestHeaders: vi.fn(async (_event, reqHeaders) => reqHeaders),
	executeSingleClusterRequestWithAuthRetry: vi.fn(async (_event, opts) => {
		const result = await opts.execute(opts.item, opts.reqHeaders)
		return { result, effectiveHeaders: opts.reqHeaders }
	})
}))

vi.mock('h3', () => ({
	defineEventHandler: (fn: any) => fn,
	getRequestHeaders: vi.fn(() => ({})),
	readBody: vi.fn(),
	setResponseStatus: vi.fn()
}))

describe('BFF Bulk Endpoints for Users', () => {
	const clusterAlpha = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }
	const clusterBeta = { name: 'Beta', clientPath: '/beta', url: 'http://beta' }

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([
			clusterAlpha,
			clusterBeta
		] as any)
	})

	it('validates empty items and invalid adm_status in bulk-update', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await usersBulkUpdateHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ user_id: 'u-1', adm_status: 2, cluster_url: '/alpha' }]
		})
		const invalidRes = await usersBulkUpdateHandler(event)
		expect(invalidRes.success).toBe(true)
		expect(invalidRes.data?.succeeded).toEqual([])
		expect(invalidRes.data?.failed).toEqual([
			{ user_id: 'u-1', cluster_url: '/alpha', error: 'Invalid adm_status' }
		])
	})

	it('forwards PATCH /api/v1/users/:id across clusters with adm_status', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ user_id: 'u-1', adm_status: 0, cluster_url: '/alpha' },
				{ user_id: 'u-2', adm_status: 1, cluster_url: '/beta' }
			]
		})

		vi.mocked(clusterService.forwardToCluster).mockImplementation(
			async () =>
				({
					status: 200,
					data: { success: true }
				}) as any
		)

		const res = await usersBulkUpdateHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([
			{ user_id: 'u-1', cluster_url: '/alpha' },
			{ user_id: 'u-2', cluster_url: '/beta' }
		])
		expect(res.data?.failed).toEqual([])

		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterAlpha,
			'/api/v1/users/u-1',
			expect.objectContaining({
				method: 'PATCH',
				body: { adm_status: 0 }
			})
		)
		expect(clusterService.forwardToCluster).toHaveBeenCalledWith(
			clusterBeta,
			'/api/v1/users/u-2',
			expect.objectContaining({
				method: 'PATCH',
				body: { adm_status: 1 }
			})
		)
	})

	it('propagates 401 when all upstream attempts return 401', async () => {
		const event = {} as any
		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [{ user_id: 'u-1', adm_status: 1, cluster_url: '/alpha' }]
		})
		vi.mocked(clusterService.forwardToCluster).mockResolvedValue({
			status: 401,
			data: { error: { detail: 'Token expired' } }
		} as any)

		const res = await usersBulkUpdateHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 401)
		expect(res.success).toBe(false)
	})

	it('handles bulk-delete with empty check and partial failure reporting', async () => {
		const event = {} as any

		vi.mocked(h3.readBody).mockResolvedValueOnce({ items: [] })
		const emptyRes = await usersBulkDeleteHandler(event)
		expect(h3.setResponseStatus).toHaveBeenCalledWith(event, 400)
		expect(emptyRes.success).toBe(false)

		vi.mocked(h3.readBody).mockResolvedValueOnce({
			items: [
				{ user_id: 'u-1', cluster_url: '/alpha' },
				{ user_id: 'u-self', cluster_url: '/alpha' }
			]
		})
		vi.mocked(clusterService.forwardToCluster).mockImplementation(async (_cluster, path) => {
			if (path === '/api/v1/users/u-1') {
				return { status: 200, data: { success: true } } as any
			}
			return {
				status: 403,
				data: { error: { detail: 'Cannot delete your own account' } }
			} as any
		})

		const res = await usersBulkDeleteHandler(event)
		expect(res.success).toBe(true)
		expect(res.data?.succeeded).toEqual([{ user_id: 'u-1', cluster_url: '/alpha' }])
		expect(res.data?.failed).toEqual([
			{
				user_id: 'u-self',
				cluster_url: '/alpha',
				error: 'Cannot delete your own account'
			}
		])
	})
})
