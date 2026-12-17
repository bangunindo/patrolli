// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type {
	ResponseClusterNodeLinksOutput,
	ResponseClusterNodeOutput
} from '@@/shared/generated/patrolliAPI.schemas.type'
import type { IBaseResponse } from '@@/shared/types/api.type'

export interface ICluster {
	key?: string
	name: string
	url: string
	clientPath?: string
}

export type OidcTokenSource = 'id_token' | 'access_token'
export type OidcTokenEndpointAuthMethod = 'client_secret_post' | 'client_secret_basic'

export interface IOidcConfig {
	issuer: string
	client_id: string
	client_secret?: string
	redirect_uri?: string
	scopes: string
	token_source: OidcTokenSource
	token_endpoint_auth_method?: OidcTokenEndpointAuthMethod
	display_name: string
	ca_cert_path?: string
}

export interface IKeycloakConfig {
	host: string
	client_id: string
	client_secret: string
	redirect_uri: string
	ca_cert_path?: string
}

export interface ICorsConfig {
	enabled?: boolean
	origin?: string | string[]
	origins?: string | string[]
	methods?: string | string[]
	allow_headers?: string | string[]
	headers?: string | string[]
	expose_headers?: string | string[]
	credentials?: boolean
	max_age?: number
}

interface IClusterSelect extends ICluster {
	label: string
	value: string
}

export interface IFormattedClusterOption {
	alias: string
	name: string
	label: string
	value: string
}

export interface IClusterListResponse extends IBaseResponse {
	data: IClusterSelect[]
}

export interface IClusterNode extends ResponseClusterNodeOutput {}
export interface IClusterNodeLinks extends ResponseClusterNodeLinksOutput {}

export interface IClusterNodeSelect extends ResponseClusterNodeOutput {
	label?: string
	value?: string
}

export interface IClusterClientItem {
	key: string
	name: string
	url: string
	clientPath: string
	label: string
	value: string
}

export interface IClustersResponse {
	status_code: number
	success: boolean
	data: IClusterClientItem[]
	is_session_invalid?: boolean
	error?: {
		title: string
		detail: string
	}
}

export interface IClusterNodeListResponse extends IBaseResponse {
	data: {
		nodes: IClusterNode[]
	}
}

export interface IClusterNodeLinksResponse extends IBaseResponse {
	data: {
		data: IClusterNodeLinks[]
	}
}
