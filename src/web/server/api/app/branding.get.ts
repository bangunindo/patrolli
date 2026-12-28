// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineEventHandler, setResponseHeader } from 'h3'
import { getBrandingConfig } from '@@/server/services/branding.service'

export default defineEventHandler((event) => {
	setResponseHeader(event, 'cache-control', 'public, max-age=60')
	return {
		status_code: 200,
		success: true,
		data: getBrandingConfig()
	}
})
