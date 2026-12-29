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

const BaseLookupTableFormSchema = CreateLookupTableBody.extend({
	name: z.string().trim().min(1, 'Name is required')
})

export interface ILookupTableForm extends z.infer<typeof BaseLookupTableFormSchema> {}

type TLookupTableSource = ILookupTableForm['source']
export type TLookupTableSourceType = TLookupTableSource['type']

// Undefined when the columns only become known once core reads the CSV header
const getKnownColumns = (source: TLookupTableSource): string[] | undefined => {
	if (source.type === 'processor') return source.columns.map((column) => column.name)
	if (source.type === 'file' && source.format.headers?.length) return source.format.headers
	return undefined
}

const getColumnType = (source: TLookupTableSource, column: string): string | undefined => {
	if (source.type === 'processor') {
		return source.columns.find(({ name }) => name === column)?.value_type
	}
	return source.type === 'file' ? source.format.type_cast?.[column] : undefined
}

// Repeats the checks core makes, so an error shows up next to its field
const checkLookupTableForm = (
	{ source, key }: Pick<ILookupTableForm, 'source' | 'key'>,
	ctx: z.RefinementCtx
) => {
	const fail = (path: string, message: string) =>
		ctx.addIssue({ code: 'custom', path: path.split('.'), message })
	const hasDuplicates = (values: string[]) => new Set(values).size !== values.length

	if (source.type !== 'file' && source.max_rows === 0) {
		fail('source.max_rows', 'Max rows must be greater than zero')
	}

	if (source.type === 'processor') {
		if (source.columns.length === 0) {
			fail('source.columns', 'At least one column is required')
		} else if (hasDuplicates(source.columns.map(({ name }) => name))) {
			fail('source.columns', 'Column names must be unique')
		}
	}

	if (source.type === 'file') {
		const headers = source.format.headers ?? []
		if (source.paths.length === 0) fail('source.paths', 'At least one path is required')
		if (source.reload_interval === 0) {
			fail('source.reload_interval', 'Reload interval must be greater than zero')
		}
		if (!source.format.has_headers && headers.length === 0) {
			fail('source.format.headers', 'Headers are required when the file has no header row')
		} else if (hasDuplicates(headers)) {
			fail('source.format.headers', 'Headers must be unique')
		}
	}

	if (!key) return

	const known = getKnownColumns(source)
	const checkKeyColumns = (path: string, columns: string[]) => {
		const unknown = known && columns.find((column) => !known.includes(column))
		const double = columns.find((column) => getColumnType(source, column) === 'double')
		if (hasDuplicates(columns)) fail(path, 'Columns must be unique')
		else if (unknown) fail(path, `"${unknown}" is not a column of this table`)
		else if (double) fail(path, `"${double}" is a double, which cannot be used as a key`)
	}

	if (key.type === 'hash') {
		if (key.key_columns.length === 0) {
			fail('key.key_columns', 'At least one key column is required')
		}
		checkKeyColumns('key.key_columns', key.key_columns)
		return
	}

	const { prefix_column: prefix, partition_columns: partitions = [] } = key
	const prefixType = getColumnType(source, prefix)
	if (known && !known.includes(prefix)) {
		fail('key.prefix_column', `"${prefix}" is not a column of this table`)
	} else if (prefixType && prefixType !== 'string') {
		fail('key.prefix_column', `"${prefix}" must be a string column holding CIDR text`)
	} else if (known?.length === 1) {
		fail('key.prefix_column', 'The table needs at least one column besides the prefix column')
	}
	if (partitions.includes(prefix)) {
		fail('key.partition_columns', 'Partition columns must not contain the prefix column')
	} else {
		checkKeyColumns('key.partition_columns', partitions)
	}
}

const KeyedLookupTableFormSchema = BaseLookupTableFormSchema.extend({
	key: ZodLookupTable.shape.key
}).superRefine(checkLookupTableForm)

// A BGP table has a fixed key that core fills in itself
const BgpLookupTableFormSchema = BaseLookupTableFormSchema.omit({ key: true }).superRefine(
	checkLookupTableForm
)

export const getLookupTableFormSchema = (sourceType?: TLookupTableSourceType) =>
	sourceType === 'bgp' ? BgpLookupTableFormSchema : KeyedLookupTableFormSchema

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
