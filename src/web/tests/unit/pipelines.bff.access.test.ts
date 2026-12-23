// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import getAccessHandler from '@@/server/api/pipelines/[pipelineId]/access.get'
import removeHandler from '@@/server/api/pipelines/[pipelineId]/access/members/remove.post'
import * as clusterService from '@@/server/services/cluster.service'

vi.mock('@@/server/services/cluster.service', () => ({
	getClustersConfig: vi.fn(),
	resolveClusterTargets: vi.fn((_header, all) => all),
	forwardToCluster: vi.fn()
}))

vi.mock('@@/server/modules/proxy/proxy.controller', () => ({
	handleProxyGet: vi.fn(async () => ({ proxied: 'get' })),
	handleProxyMutation: vi.fn(async () => ({ proxied: 'mutation' }))
}))

vi.mock('@@/server/services/auth-refresh.service', () => ({
	executeSingleClusterRequestWithAuthRetry: vi.fn(async (_event, opts) => {
		const result = await opts.execute(opts.item, opts.reqHeaders)
		return { result, effectiveHeaders: opts.reqHeaders }
	})
}))

vi.mock('h3', () => ({
	defineEventHandler: (fn: any) => fn,
	getRequestHeaders: vi.fn(() => ({})),
	getQuery: vi.fn(() => ({})),
	getRouterParam: vi.fn((event: any, name: string) => event.context.params?.[name]),
	readBody: vi.fn(),
	setResponseStatus: vi.fn()
}))

const cluster = { name: 'Alpha', clientPath: '/alpha', url: 'http://alpha' }

function makeEvent() {
	return { context: { params: { pipelineId: 'pipe-1' } } } as any
}

describe('BFF pipeline access routes', () => {
	const env = { ...process.env }

	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(clusterService.getClustersConfig).mockReturnValue([cluster] as any)
	})

	afterEach(() => {
		process.env = { ...env }
	})

	it('forwards to core through the proxy when the mock is off', async () => {
		process.env.PIPELINE_ACCESS_MOCK = 'false'

		const getEvent = makeEvent()
		expect(await getAccessHandler(getEvent)).toEqual({ proxied: 'get' })
		expect(getEvent.context.params.path).toBe('pipelines/pipe-1/access')

		const removeEvent = makeEvent()
		expect(await removeHandler(removeEvent)).toEqual({ proxied: 'mutation' })
		expect(removeEvent.context.params.path).toBe('pipelines/pipe-1/access/members/remove')
		expect(clusterService.forwardToCluster).not.toHaveBeenCalled()
	})
})
