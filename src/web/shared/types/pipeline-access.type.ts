// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

// Proposed contract for the pipeline access API.
// Replace with orval-generated types once the backend ships these endpoints.

import type { IBaseResponse } from '@@/shared/types/api.type'

/** Matches `PipelineRole` and `pipeline_user_roles.role` in core. */
export type PipelineMemberRole = 'editor' | 'viewer'

export interface IPipelineAccessUser {
	user_id: string
	username: string
	display_name?: string | null
	email?: string | null
}

export interface IPipelineMember extends IPipelineAccessUser {
	role: PipelineMemberRole
	last_updated: string
}

export interface IPipelineAccess {
	/** Null when the owner was deleted. */
	owner: IPipelineAccessUser | null
	members: IPipelineMember[]
	/** Whether the caller may invite, update, or remove members. */
	can_manage: boolean
}

export interface IPipelineMemberRoleItem {
	user_id: string
	role: PipelineMemberRole
}

export interface IInvitePipelineMembersRequest {
	members: IPipelineMemberRoleItem[]
}

export interface IUpdatePipelineMembersRequest {
	members: IPipelineMemberRoleItem[]
}

export interface IRemovePipelineMembersRequest {
	user_ids: string[]
}

export type IPipelineAccessResponse = IBaseResponse & {
	data?: IPipelineAccess
}
