// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type {
	CreateProcessorBody,
	ListProcessorsQueryParams
} from '@@/shared/generated/processors.type'
import {
	ListProcessorResponseInner,
	type AttributeFilter,
	type AddAttributes,
	type AttributeCollect,
	type DnsLookup,
	type DropAttributes,
	type MaskAttributes,
	type RenameAttributes,
	type Transform
} from '@@/shared/generated/patrolliAPI.schemas.type'
import type z from 'zod'
import type { IBaseResponse, IFilterParam } from '@@/shared/types/api.type'

export type AttributeLookupCast = 'bool' | 'integer' | 'string' | 'ip'

export interface IAttributeLookupInput {
	key: string
	cast?: AttributeLookupCast | null
	table?: 'record' | 'scope' | 'resource' | null
}

export interface IAttributeLookupMatch {
	keys?: Record<string, IAttributeLookupInput>
	point?: IAttributeLookupInput | null
}

export interface IAttributeLookupRule {
	lookup_table: string
	table: 'record' | 'scope' | 'resource'
	match: IAttributeLookupMatch
	output: Record<string, string>
	when?: AttributeFilter | null
}

export interface IAttributeLookup {
	lookups: IAttributeLookupRule[]
	overwrite?: boolean
	when?: AttributeFilter | null
}

export type ProcessorConfigMap = {
	null: undefined
	attribute_filter: AttributeFilter
	drop_attributes: DropAttributes
	add_attributes: AddAttributes
	rename_attributes: RenameAttributes
	attribute_lookup: IAttributeLookup
	attribute_collect: AttributeCollect
	transform: Transform
	dns_lookup: DnsLookup
	mask_attributes: MaskAttributes
}

export interface IProcessor<
	T extends keyof ProcessorConfigMap = keyof ProcessorConfigMap
> extends Omit<z.infer<typeof ListProcessorResponseInner>, 'adm_status' | 'config'> {
	config: { type?: T; module?: T; config?: ProcessorConfigMap[T] | any }
	adm_status: number
	cluster_url?: string
	cluster_name?: string
}

export interface IProcessorForm<
	T extends keyof ProcessorConfigMap = keyof ProcessorConfigMap
> extends Omit<z.infer<typeof CreateProcessorBody>, 'config'> {
	config: { type?: T; module?: T; config?: ProcessorConfigMap[T] | any }
}

export interface IProcessorListParams
	extends
		Omit<Partial<z.infer<typeof ListProcessorsQueryParams>>, keyof IFilterParam>,
		IFilterParam {}

export interface IProcessorListResponse extends IBaseResponse {
	data: {
		processors: IProcessor[]
		total: number
	}
}
