// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { performTokenRefresh } from '@@/server/services/auth-refresh.service'
import { verifyUserClusterAccessWithStatus } from '@@/server/services/cluster-access.service'
import { getClustersConfig } from '@@/server/services/cluster.service'
import { clearAuthCookies, getAuthCookies, isJwtExpired } from '@@/server/utils/auth-cookies'
import type { H3Event } from 'h3'
import { getRequestHeaders, setResponseHeader, setResponseStatus } from 'h3'
import type { IClustersResponse } from '@@/shared/types/cluster.type'
import { formatClusterList } from './clusters.utils'

function buildUnauthorizedClustersResponse(event: H3Event): IClustersResponse {
	clearAuthCookies(event)
	setResponseStatus(event, 401)
	return {
		status_code: 401,
		success: false,
		is_session_invalid: true,
		data: [],
		error: {
			title: 'Unauthorized',
			detail: 'Session is no longer valid on configured clusters'
		}
	}
}

function buildTransientErrorClustersResponse(event: H3Event, status = 503): IClustersResponse {
	const resolvedStatus = status >= 500 ? status : 503
	setResponseStatus(event, resolvedStatus)
	return {
		status_code: resolvedStatus,
		success: false,
		data: [],
		error: {
			title: 'Service Unavailable',
			detail: 'Unable to verify cluster access due to a temporary upstream error'
		}
	}
}

async function refreshClusterAccessToken(
	event: H3Event,
	cookies: ReturnType<typeof getAuthCookies>
): Promise<{ accessToken: string } | { errorResponse: IClustersResponse }> {
	const refreshResult = await performTokenRefresh(event, {
		refreshToken: cookies.refresh_token!,
		authProvider: cookies.auth_provider || 'local',
		clusterHeader: cookies.active_cluster_url
	})
	if (refreshResult.ok && refreshResult.tokens?.access_token) {
		return { accessToken: refreshResult.tokens.access_token }
	}
	if (refreshResult.isSessionInvalid) {
		return { errorResponse: buildUnauthorizedClustersResponse(event) }
	}
	return { errorResponse: buildTransientErrorClustersResponse(event, refreshResult.status) }
}

/**
 * Handles GET /api/clusters listing available clusters for the frontend.
 * When authenticated, strictly returns only clusters the user has access to (fail-closed).
 */
export async function handleGetClusters(event: H3Event): Promise<IClustersResponse> {
	setResponseHeader(event, 'cache-control', 'private, no-store')
	const allClusters = getClustersConfig(event)

	const cookies = getAuthCookies(event)
	let accessToken =
		cookies.access_token || getRequestHeaders(event).authorization?.replace(/^Bearer\s+/i, '')
	let didRefresh = false

	if (cookies.refresh_token && (!accessToken || isJwtExpired(accessToken))) {
		const refreshed = await refreshClusterAccessToken(event, cookies)
		if ('errorResponse' in refreshed) {
			return refreshed.errorResponse
		}
		accessToken = refreshed.accessToken
		didRefresh = true
	}

	if (accessToken && isJwtExpired(accessToken)) {
		return buildUnauthorizedClustersResponse(event)
	}

	if (accessToken) {
		try {
			let accessResult = await verifyUserClusterAccessWithStatus(event, accessToken)
			if (
				accessResult.clusters.length === 0 &&
				accessResult.sawUnauthorized &&
				!didRefresh &&
				cookies.refresh_token
			) {
				const refreshed = await refreshClusterAccessToken(event, cookies)
				if ('errorResponse' in refreshed) {
					return refreshed.errorResponse
				}
				accessResult = await verifyUserClusterAccessWithStatus(event, refreshed.accessToken)
			}
			if (accessResult.clusters.length > 0) {
				return {
					status_code: 200,
					success: true,
					data: accessResult.clusters
				}
			}
			if (accessResult.allUnauthorized) {
				return buildUnauthorizedClustersResponse(event)
			}
			if (accessResult.hadTransientError) {
				return buildTransientErrorClustersResponse(event, 503)
			}
			return {
				status_code: 200,
				success: true,
				data: []
			}
		} catch {
			return buildTransientErrorClustersResponse(event, 503)
		}
	}

	if (cookies.is_authenticated) {
		return buildUnauthorizedClustersResponse(event)
	}

	return {
		status_code: 200,
		success: true,
		data: formatClusterList(allClusters)
	}
}
