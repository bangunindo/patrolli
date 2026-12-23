// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineEventHandler } from 'h3'
import { handlePipelineAccess } from '@@/server/modules/pipelines/pipeline-access.controller'

export default defineEventHandler((event) => {
	return handlePipelineAccess(event, 'update')
})
