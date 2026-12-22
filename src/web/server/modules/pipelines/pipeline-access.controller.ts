// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import { getQuery, getRequestHeaders, getRouterParam, readBody, setResponseStatus } from 'h3'
import { handleProxyGet, handleProxyMutation } from '@@/server/modules/proxy/proxy.controller'
import { getClustersConfig, resolveClusterTargets } from '@@/server/services/cluster.service'
import {
	extractUpstreamError,
	forwardBulkClusterRequest,
	isUpstreamSuccess
} from '@@/server/utils/bulk'
import type { IPipelineAccessUser } from '@@/shared/types/pipeline-access.type'
import {
	getMockMembers,
	inviteMockMembers,
	isPipelineAccessMockEnabled,
	removeMockMembers,
	updateMockMembers
} from './pipeline-access.mock'

type AccessAction = 'get' | 'invite' | 'update' | 'remove'

const UPSTREAM_SUFFIX: Record<AccessAction, string> = {
	get: 'access',
	invite: 'access/members',
	update: 'access/members',
	remove: 'access/members/remove'
}

function errorResponse(event: H3Event, status: number, detail: string) {
	setResponseStatus(event, status)
	return {
		success: false,
		status_code: status,
		error: { title: 'Pipeline access', detail }
	}
}

/** Forwards to core through the generic proxy, which reads the path from `params.path`. */
function forwardToCore(event: H3Event, pipelineId: string, action: AccessAction) {
	event.context.params = {
		...event.context.params,
		path: `pipelines/${encodeURIComponent(pipelineId)}/${UPSTREAM_SUFFIX[action]}`
	}
	return action === 'get' ? handleProxyGet(event) : handleProxyMutation(event)
}

class UpstreamError extends Error {
	constructor(
		public readonly status: number,
		message: string
	) {
		super(message)
	}
}

function createMockDeps(event: H3Event, pipelineId: string) {
	const reqHeaders = getRequestHeaders(event) as Record<string, string>
	const clusterHeader =
		reqHeaders['x-cluster-url'] || (getQuery(event).cluster as string | undefined) || null
	const cluster = resolveClusterTargets(clusterHeader, getClustersConfig(event))[0]
	if (!cluster) return null

	const get = async (path: string) =>
		(
			await forwardBulkClusterRequest(event, {
				cluster,
				reqHeaders,
				clusterHeader,
				method: 'GET',
				path
			})
		).result

	const getUser = async (userId: string): Promise<IPipelineAccessUser | null> => {
		const result = await get(`/api/v1/users/${encodeURIComponent(userId)}`)
		const user = isUpstreamSuccess(result) ? result.data?.data : null
		if (!user) return null
		return {
			user_id: user.user_id,
			username: user.username,
			display_name: user.display_name ?? null,
			email: user.email ?? null
		}
	}

	// Also checks that the pipeline exists and is visible, like core would.
	const getOwner = async () => {
		const result = await get(`/api/v1/pipelines/${encodeURIComponent(pipelineId)}`)
		if (!isUpstreamSuccess(result)) {
			throw new UpstreamError(
				result.status,
				extractUpstreamError(result, 'Failed to fetch pipeline')
			)
		}
		const ownerId: string | undefined = result.data?.data?.owner_user_id
		return ownerId ? getUser(ownerId) : null
	}

	return { getUser, getOwner, key: `${cluster.url}|${pipelineId}` }
}

export async function handlePipelineAccess(event: H3Event, action: AccessAction) {
	const pipelineId = getRouterParam(event, 'pipelineId') || ''
	if (!pipelineId) return errorResponse(event, 400, 'Missing pipeline id')

	if (!isPipelineAccessMockEnabled()) return forwardToCore(event, pipelineId, action)

	const mock = createMockDeps(event, pipelineId)
	if (!mock) return errorResponse(event, 502, 'No clusters configured')

	try {
		const owner = await mock.getOwner()
		const body = action === 'get' ? undefined : ((await readBody(event)) ?? {})
		const members =
			action === 'invite'
				? await inviteMockMembers(mock.key, body, mock.getUser)
				: action === 'update'
					? updateMockMembers(mock.key, body)
					: action === 'remove'
						? removeMockMembers(mock.key, body)
						: getMockMembers(mock.key)

		return { success: true, status_code: 200, data: { owner, members, can_manage: true } }
	} catch (err) {
		if (err instanceof UpstreamError) return errorResponse(event, err.status, err.message)
		throw err
	}
}
