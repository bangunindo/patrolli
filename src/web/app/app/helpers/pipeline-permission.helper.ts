// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { IAuthUser } from '@@/shared/types/auth.type'
import type {
	IPipelineMember,
	IPipelinePermissions,
	PipelineMemberRole
} from '@@/shared/types/pipeline-access.type'

/** Mirrors the pipeline role grants in core. A null role means full access. */
export function permissionsForRole(role: PipelineMemberRole | null): IPipelinePermissions {
	const full = role === null
	const editor = full || role === 'editor'
	return {
		canEdit: editor,
		canOperate: editor,
		canPreviewDraft: editor,
		canInvite: editor,
		canManageInvitations: full,
		canManageHostsSinks: full,
		canTransfer: full,
		canDelete: full
	}
}

/**
 * Invitations that may belong to an SSO caller. Core links accounts by one configurable claim
 * that the web does not know, so a match can also be another user.
 */
export function findSsoCandidates(
	invitations: IPipelineMember[],
	user: IAuthUser
): IPipelineMember[] {
	const names = [user.username, user.preferred_username, user.email].filter(Boolean)
	return invitations.filter((i) => names.includes(i.username))
}
