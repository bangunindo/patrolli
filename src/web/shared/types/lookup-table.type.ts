// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import {
	CreateLookupTableBody,
	ListLookupTablesQueryParams,
	ListLookupTablesResponse
} from '@@/shared/generated/lookup-tables.type'
import { z } from 'zod'
import type { IBaseResponse, TAdmStatus } from '@@/shared/types/api.type'

export const ZodLookupTable =
	ListLookupTablesResponse.shape.data.unwrap().shape.lookup_tables.element

export interface ILookupTable extends z.infer<typeof ZodLookupTable> {
	cluster_url?: string
	cluster_name?: string
}

export const LookupTableFormSchema = CreateLookupTableBody.extend({
	name: z.string().min(1, 'Name is required')
}).refine((form) => form.source.type === 'bgp' || !!form.key, {
	// Core only falls back to a built-in key for BGP sources
	message: 'Key is required',
	path: ['key']
})

export interface ILookupTableForm extends z.infer<typeof LookupTableFormSchema> {}

// Core always orders by name, so there is no order_by / order_dir here
export interface ILookupTableListParams extends Partial<
	z.infer<typeof ListLookupTablesQueryParams>
> {}

export interface ILookupTableListResponse extends IBaseResponse {
	data: {
		lookup_tables: ILookupTable[]
		total: number
	}
}

export interface ILookupTableResponse extends IBaseResponse {
	data?: ILookupTable
}

export interface IBulkLookupTableStatusItem {
	lookup_table_id: string
	name: string
	source: unknown
	key: unknown
	labels?: unknown
	adm_status: TAdmStatus
	cluster_url?: string
}

export interface IBulkLookupTableDeleteItem {
	lookup_table_id: string
	cluster_url?: string
}

export interface IBulkLookupTableStatusRequest {
	items: IBulkLookupTableStatusItem[]
}

export interface IBulkLookupTableDeleteRequest {
	items: IBulkLookupTableDeleteItem[]
}

export interface IBulkLookupTableBffSuccess {
	lookup_table_id: string
	cluster_url?: string
}

export interface IBulkLookupTableBffFailure {
	lookup_table_id: string
	cluster_url?: string
	error: string
}

export interface IBulkLookupTableBffResponse extends IBaseResponse {
	data?: {
		succeeded: IBulkLookupTableBffSuccess[]
		failed: IBulkLookupTableBffFailure[]
	}
}
