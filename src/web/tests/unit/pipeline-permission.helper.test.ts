// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { findSsoCandidates, permissionsForRole } from '@/app/helpers/pipeline-permission.helper'
import type { IAuthUser } from '@@/shared/types/auth.type'
import type { IPipelineMember } from '@@/shared/types/pipeline-access.type'

const allowed = (role: 'editor' | 'viewer' | null) =>
	Object.entries(permissionsForRole(role))
		.filter(([, value]) => value)
		.map(([key]) => key)

describe('permissionsForRole', () => {
	it('matches the pipeline role grants in core', () => {
		expect(allowed('viewer')).toEqual([])
		expect(allowed('editor')).toEqual(['canEdit', 'canOperate', 'canPreviewDraft', 'canInvite'])
		expect(allowed(null)).toHaveLength(8)
	})
})

describe('findSsoCandidates', () => {
	const invitations = [
		{ user_id: 'id-budi', username: 'budi', role: 'editor' },
		{ user_id: 'id-sari', username: 'sari@example.test', role: 'viewer' }
	] as IPipelineMember[]
	const ids = (user: IAuthUser) => findSsoCandidates(invitations, user).map((i) => i.user_id)

	it('returns every invitation that matches a name in the token', () => {
		expect(ids({ sub: 'idp-1', preferred_username: 'budi' })).toEqual(['id-budi'])
		expect(ids({ preferred_username: 'budi', email: 'sari@example.test' })).toEqual([
			'id-budi',
			'id-sari'
		])
		expect(ids({ sub: 'x', username: 'x' })).toEqual([])
	})
})
