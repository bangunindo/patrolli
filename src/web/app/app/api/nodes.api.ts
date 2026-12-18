// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { httpService } from '@/app/services/http.service'
import type {
	IClusterNodeLinksResponse,
	IClusterNodeListResponse
} from '@@/shared/types/cluster.type'

const nodesApi = {
	path: '/api/nodes',

	async getNodes(clusterURLs?: string[]): Promise<IClusterNodeListResponse | undefined> {
		return httpService.get(this.path, undefined, clusterURLs)
	},

	async getNodeLinks(nodeId: string): Promise<IClusterNodeLinksResponse | undefined> {
		return httpService.get(`${this.path}/${nodeId}/links`, undefined)
	}
}

export default nodesApi
