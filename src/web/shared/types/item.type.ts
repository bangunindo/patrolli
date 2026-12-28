// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { ActivityState } from '@/app/helpers/itemstats.helper'
import type { ItemHealthFilterState } from '@@/shared/constants/items.constant'
import {
	CreateHostItemBody,
	CreateTemplateItemBody,
	GetItemResponse,
	ListItemsQueryParams,
	ListItemsResponse
} from '@@/shared/generated/items.type'
import type {
	ExecuteNowResponse,
	ResponseDataExecuteNowResponse,
	ResponseDataItemIpStatsResponseOutput
} from '@@/shared/generated/patrolliAPI.schemas.type'
import type { IBaseResponse, IFilterParam, TAdmStatus } from '@@/shared/types/api.type'
import { z } from 'zod'

export const ZodItem = GetItemResponse.shape.data.unwrap()
export const ZodItems = ListItemsResponse.shape.data.unwrap().shape.items.element
const ZodItemConfig = CreateHostItemBody.shape.config

export type ItemType = z.infer<typeof ZodItemConfig>['type']

export const ItemType = ZodItemConfig.options.reduce(
	(acc, option) => {
		const typeValue = option.shape.type.options[0] as ItemType

		const uppercaseKey = typeValue.toUpperCase() as Uppercase<ItemType>

		acc[uppercaseKey] = typeValue

		return acc
	},
	{} as Record<Uppercase<ItemType>, ItemType>
)

export interface IItems extends z.infer<typeof ZodItems> {
	cluster_url?: string
	cluster_name?: string
}

export interface IItem extends z.infer<typeof ZodItem> {
	cluster_url?: string
	cluster_name?: string
}

export enum ItemCategory {
	HOST_ONLY = 'HOST_ONLY',
	APPLIED_TEMPLATE = 'APPLIED_TEMPLATE',
	TEMPLATE_ROOT = 'TEMPLATE_ROOT',
	TEMPLATE_INHERITED = 'TEMPLATE_INHERITED'
}

const preprocessNumber = (val: any) => {
	if (val === '' || val === null || val === undefined || Number.isNaN(val)) return undefined
	return Number(val)
}

export const ItemFormSchema = CreateHostItemBody.extend({
	name: z.string().min(1, 'Name is required'),
	host_id: z.string().min(1, 'Host is required'),
	schedule: z.string().min(1, 'Schedule is required'),
	adm_status: z.number({ error: 'Status is required' }),
	flags: z.preprocess(
		preprocessNumber,
		z.number({
			error: (iss) =>
				iss.input === undefined ? 'Flags is required' : 'Flags must be a valid number'
		})
	),
	timeout_ms: z.preprocess(
		preprocessNumber,
		z
			.number({
				error: (iss) =>
					iss.input === undefined
						? 'Timeout is required'
						: 'Timeout must be a valid number'
			})
			.min(1, 'Timeout must be at least 1')
	)
})

export const TemplateItemFormSchema = CreateTemplateItemBody.extend({
	name: z.string().min(1, 'Name is required'),
	template_id: z.string().min(1, 'Template is required'),
	schedule: z.string().min(1, 'Schedule is required'),
	adm_status: z.number({ error: 'Status is required' }),
	flags: z.preprocess(
		preprocessNumber,
		z.number({
			error: (iss) =>
				iss.input === undefined ? 'Flags is required' : 'Flags must be a valid number'
		})
	),
	timeout_ms: z.preprocess(
		preprocessNumber,
		z
			.number({
				error: (iss) =>
					iss.input === undefined
						? 'Timeout is required'
						: 'Timeout must be a valid number'
			})
			.min(1, 'Timeout must be at least 1')
	)
})

export interface IItemForm extends z.infer<typeof ItemFormSchema> {}
export interface IItemTemplateForm extends z.infer<typeof CreateTemplateItemBody> {}
export interface IItemIPStatsResponse extends ResponseDataItemIpStatsResponseOutput {}

export interface IItemListParams
	extends Partial<z.infer<typeof ListItemsQueryParams>>, IFilterParam {
	name?: string
	order_by?: 'item_id' | 'name' | 'last_updated'
	host_template_ids?: string[]
	host_ids?: string[]
	template_ids?: string[]
	types?: ItemType[]
	endpoint_ids?: string[]
	listener_ids?: string[]
	processor_id?: string
	exclusivity?: any[]
}

export interface IItemFilterState extends IItemListParams {
	states?: ItemHealthFilterState[]
}

export interface IItemByStateListParams {
	states: ItemHealthFilterState[]
	monitored_by?: string
	item_ids?: string[]
	name?: string
	host_ids?: string[]
	endpoint_ids?: string[]
	listener_ids?: string[]
	processor_id?: string
	types?: ItemType[]
	limit?: number
	offset?: number
}

export interface IItemIpStatsParams {
	ip?: string
	sort?: 'ip' | 'first_seen' | 'last_seen' | 'total_records'
	order?: 'asc' | 'desc'
	limit?: number
	offset?: number
}

export interface IItemListResponse extends IBaseResponse {
	data: {
		items: IItems[]
		total: number
	}
}

export interface IItemByStateListResponse extends IBaseResponse {
	data: {
		items: IItems[]
		total: number
		unreachable_nodes?: string[]
		next_after_item_id?: string | null
	}
}

export interface IItemResponse extends IBaseResponse {
	data?: IItem
}

export interface IItemIpStats extends Pick<IItemIPStatsResponse, 'data'> {}

export type IExecuteNowData = ExecuteNowResponse

export type IExecuteNowResponse = ResponseDataExecuteNowResponse

export type ExecuteNowOutcome =
	| 'scheduled'
	| 'already_running'
	| 'not_schedulable'
	| 'not_found'
	| 'unreachable'
	| 'error'

export interface IExecuteNowResult {
	outcome: ExecuteNowOutcome
	statusCode?: number
	title: string
	message: string
	nodeId?: string
	failedNodes?: number
}

export interface IStateMeta {
	label: string
	sublabel: string
	color: string
	dotClass: string
	icon: string
}

export type StateMeta = IStateMeta

export interface IFailureKindMeta {
	label: string
	/** 'Platform' means the product itself; it is shown as the configured product name. */
	category: 'Target' | 'Config' | 'Platform'
	/** May contain the `{product}` token; render through `brandFailureKindMeta`. */
	hint: string
	color: string
}

export type FailureKindMeta = IFailureKindMeta

export interface IActivityBucket {
	step: number
	time: Date
	startTime: string
	endTime: string
	timeLabel: string
	state: ActivityState
}

export type ActivityBucket = IActivityBucket

export interface IBulkItemStatusItem {
	item_id: string
	adm_status: TAdmStatus
	cluster_url?: string
}

export interface IBulkItemDeleteItem {
	item_id: string
	cluster_url?: string
}

export interface IBulkItemStatusRequest {
	items: IBulkItemStatusItem[]
}

export interface IBulkItemDeleteRequest {
	items: IBulkItemDeleteItem[]
}

export interface IBulkItemBffSuccess {
	item_id: string
	cluster_url?: string
}

export interface IBulkItemBffFailure {
	item_id: string
	cluster_url?: string
	error: string
}

export interface IBulkItemBffResponse extends IBaseResponse {
	data?: {
		succeeded: IBulkItemBffSuccess[]
		failed: IBulkItemBffFailure[]
	}
}
