// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { H3Event } from 'h3'
import { forwardToCluster, getClustersConfig } from '@@/server/services/cluster.service'
import { formatClusterList } from '@@/server/modules/clusters/clusters.utils'
import type { IClusterClientItem } from '@@/shared/types/cluster.type'

export interface IClusterAccessResult {
	clusters: IClusterClientItem[]
	sawUnauthorized: boolean
	allUnauthorized: boolean
	hadTransientError: boolean
}

/**
 * Verifies which clusters the authenticated user has access to by querying GET /api/v1/nodes
 * on each configured cluster, returning accessible clusters and status flags.
 */
export async function verifyUserClusterAccessWithStatus(
	event: H3Event,
	accessToken: string
): Promise<IClusterAccessResult> {
	if (!accessToken) {
		return {
			clusters: [],
			sawUnauthorized: false,
			allUnauthorized: false,
			hadTransientError: false
		}
	}

	const allClusters = getClustersConfig(event)
	if (!allClusters || allClusters.length === 0) {
		return {
			clusters: [],
			sawUnauthorized: false,
			allUnauthorized: false,
			hadTransientError: false
		}
	}

	const checkResults = await Promise.all(
		allClusters.map(async (cluster) => {
			try {
				const res = await forwardToCluster(cluster, '/api/v1/nodes', {
					method: 'GET',
					headers: {
						authorization: `Bearer ${accessToken}`
					}
				})
				return {
					cluster,
					hasAccess: res.status === 200,
					isUnauthorized: res.status === 401,
					isTransientError: res.status >= 500
				}
			} catch {
				return {
					cluster,
					hasAccess: false,
					isUnauthorized: false,
					isTransientError: true
				}
			}
		})
	)

	const accessibleClusters = checkResults
		.filter((result) => result.hasAccess)
		.map((result) => result.cluster)

	const formatted = formatClusterList(accessibleClusters)
	return {
		clusters: formatted,
		sawUnauthorized: checkResults.some((result) => result.isUnauthorized),
		allUnauthorized:
			checkResults.length > 0 && checkResults.every((result) => result.isUnauthorized),
		hadTransientError: checkResults.some((result) => result.isTransientError)
	}
}
