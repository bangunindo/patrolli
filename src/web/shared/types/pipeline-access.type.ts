// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type {
	PipelineInvitationEntry,
	PipelineRole
} from '@@/shared/generated/patrolliAPI.schemas.type'

export type PipelineMemberRole = PipelineRole

export interface IPipelineAccessUser {
	user_id: string
	username: string
	display_name?: string | null
	email?: string | null
}

export type IPipelineMember = PipelineInvitationEntry

export interface IPipelineAccess {
	/** Null when the owner was deleted. */
	owner: IPipelineAccessUser | null
	members: IPipelineMember[]
}

export interface IPipelinePermissions {
	canEdit: boolean
	canOperate: boolean
	canPreviewDraft: boolean
	canInvite: boolean
	canManageInvitations: boolean
	canManageHostsSinks: boolean
	canTransfer: boolean
	canDelete: boolean
}
