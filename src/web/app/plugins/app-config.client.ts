// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useAuthStore } from '@/stores/auth.store'

export default defineNuxtPlugin(async () => {
	try {
		const authStore = useAuthStore()
		await authStore.refreshUserClusters()
	} catch (error) {
		console.error('Failed to load runtime configuration (/api/clusters):', error)
	}
})
