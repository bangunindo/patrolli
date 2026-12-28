// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { IPipelinePermissions, PipelineMemberRole } from '@@/shared/types/pipeline-access.type'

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
