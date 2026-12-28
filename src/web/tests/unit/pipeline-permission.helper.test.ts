// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { permissionsForRole } from '@/app/helpers/pipeline-permission.helper'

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
