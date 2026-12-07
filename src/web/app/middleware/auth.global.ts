// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useAuthStore } from '@/stores/auth.store'
import {
	buildLoginRedirectRoute,
	isAccountPath,
	sanitizeRedirectPath
} from '@@/shared/utils/redirect'

export default defineNuxtRouteMiddleware((to) => {
	const authStore = useAuthStore()
	const isAuthenticated = authStore.hasActiveSession()
	const isAuthRequired = to.meta.requiresAuth !== false

	if (isAuthRequired && !isAuthenticated) {
		return navigateTo(buildLoginRedirectRoute(to.fullPath))
	}

	if (!isAuthRequired && isAuthenticated && isAccountPath(to.path)) {
		const safeRedirect = sanitizeRedirectPath(to.query.redirect)
		return navigateTo(safeRedirect || '/configuration/host')
	}
})
