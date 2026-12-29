// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineEventHandler } from 'h3'
import { handleBulkUpdateLookupTableStatus } from '@@/server/modules/lookup-tables/lookup-tables.controller'

export default defineEventHandler((event) => {
	return handleBulkUpdateLookupTableStatus(event)
})
