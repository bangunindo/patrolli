// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { AxiosRequestConfig } from 'axios'
import { BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type { IBaseResponse } from '@@/shared/types/api.type'
import type {
	IBulkTemplateBffResponse,
	IBulkTemplateDeleteRequest,
	ITemplateApplyForm,
	ITemplateForm,
	ITemplateLinkToPayload,
	ITemplateListParams,
	ITemplateListResponse,
	ITemplateResponse,
	ITemplateUnapplyForm
} from '@@/shared/types/template.type'
import { httpService } from '@/app/services/http.service'

const templatesApi = {
	path: '/api/templates',

	async getTemplates(
		query?: ITemplateListParams,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<ITemplateListResponse | undefined> {
		return httpService.get(
			this.path,
			{
				...config,
				params: query ?? {}
			},
			clusterURLs
		)
	},

	async createTemplate(
		payload: ITemplateForm,
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		return httpService.post(this.path, payload, undefined, clusterURLs)
	},

	async linkTemplate(
		templateId: string,
		payload?: ITemplateLinkToPayload,
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		return httpService.put(`${this.path}/link/${templateId}`, payload, undefined, clusterURLs)
	},

	async unlinkTemplate(
		templateId: string,
		payload: { unlink_from_template_id: string },
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		return httpService.put(`${this.path}/unlink/${templateId}`, payload, undefined, clusterURLs)
	},

	async getTemplateById(
		templateId: string,
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		return httpService.get(`${this.path}/${templateId}`, undefined, clusterURLs)
	},

	async updateTemplate(
		templateId: string,
		payload: ITemplateForm,
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		return httpService.put(`${this.path}/${templateId}`, payload, undefined, clusterURLs)
	},

	async deleteTemplate(
		templateId: string,
		clusterURLs?: string[]
	): Promise<ITemplateResponse | undefined> {
		try {
			return await httpService.delete(`${this.path}/${templateId}`, undefined, clusterURLs)
		} catch (error: any) {
			throw new Error(error.message || 'Failed to delete template')
		}
	},

	async applyTemplate(
		payload: ITemplateApplyForm,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IBaseResponse | null | undefined> {
		const url = `${this.path}/apply`
		return httpService.post(url, payload, config, clusterURLs)
	},

	async unapplyTemplate(
		payload: ITemplateUnapplyForm,
		clusterURLs?: string[],
		config?: AxiosRequestConfig
	): Promise<IBaseResponse | null | undefined> {
		const url = `${this.path}/unapply`
		return httpService.post(url, payload, config, clusterURLs)
	},

	async bulkDeleteTemplates(
		payload: IBulkTemplateDeleteRequest,
		config?: AxiosRequestConfig
	): Promise<IBulkTemplateBffResponse | undefined> {
		return httpService.post(`${this.path}/bulk-delete`, payload, {
			timeout: BULK_REQUEST_TIMEOUT_MS,
			...config
		})
	}
}

export default templatesApi
