// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineEventHandler } from 'h3'
import { handleBulkDeleteUsers } from '@@/server/modules/users/users.controller'

export default defineEventHandler((event) => {
	return handleBulkDeleteUsers(event)
})
