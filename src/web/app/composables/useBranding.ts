// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { BRANDING_ASSET_URLS, DEFAULT_BRANDING } from '@@/shared/constants/branding.constant'
import type { IBrandingConfig } from '@@/shared/types/branding.type'
import { computed } from 'vue'

interface IBrandingResponse {
	success: boolean
	data?: IBrandingConfig
}

/**
 * Operator-configured branding from config-web.yaml (`branding.product_name`).
 * The shared fetch key makes every caller reuse one request, and the SSR payload carries it to the client.
 */
export function useBranding() {
	const { data } = useFetch<IBrandingResponse>('/api/app/branding', {
		key: 'app-branding',
		default: () => ({ success: true, data: { ...DEFAULT_BRANDING } })
	})

	const branding = computed<IBrandingConfig>(() => {
		const res = data.value
		return res?.success && res.data ? res.data : { ...DEFAULT_BRANDING }
	})

	return {
		branding,
		productName: computed(() => branding.value.product_name || DEFAULT_BRANDING.product_name),
		/** Logo URLs; the server serves the operator's file or falls back to the Patrolli logo. */
		logoLightUrl: BRANDING_ASSET_URLS['logo-light'],
		logoDarkUrl: BRANDING_ASSET_URLS['logo-dark']
	}
}
