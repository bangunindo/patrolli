// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { defineEventHandler, getRouterParam } from 'h3'
import { handleProxyGet } from '@@/server/modules/proxy/proxy.controller'

// The other `[userId]` routes shadow the catch-all proxy, so GET needs its own.
export default defineEventHandler((event) => {
	const userId = getRouterParam(event, 'userId') || ''
	event.context.params = { ...event.context.params, path: `users/${encodeURIComponent(userId)}` }
	return handleProxyGet(event)
})
