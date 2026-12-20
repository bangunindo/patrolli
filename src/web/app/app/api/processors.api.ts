// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { IProcessorListParams, IProcessorListResponse } from '@@/shared/types/processor.type'
import { httpService } from '@/app/services/http.service'

const processorApi = {
	path: '/api/processors',

	async get(
		query?: IProcessorListParams,
		clusterURLs?: string[]
	): Promise<IProcessorListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				params: query ?? {}
			},
			clusterURLs
		)
	}
}

export default processorApi
