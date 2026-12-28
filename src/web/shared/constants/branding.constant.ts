// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { BrandingAssetName, IBrandingConfig } from '@@/shared/types/branding.type'

export const DEFAULT_PRODUCT_NAME = 'Patrolli'

export const MAX_PRODUCT_NAME_LENGTH = 64

/** Placeholder replaced with the configured product name when UI text is rendered. */
export const PRODUCT_NAME_TOKEN = '{product}'

export const DEFAULT_BRANDING: Readonly<IBrandingConfig> = Object.freeze({
	product_name: DEFAULT_PRODUCT_NAME
})

/** Logo and favicon slots an operator can replace via `branding.logo` / `branding.favicon`. */
export const BRANDING_ASSET_NAMES = ['logo-light', 'logo-dark', 'favicon'] as const

/** Stable URLs the UI loads; the server picks the operator's file or the bundled default. */
export const BRANDING_ASSET_URLS: Readonly<Record<BrandingAssetName, string>> = Object.freeze({
	'logo-light': '/branding/logo-light',
	'logo-dark': '/branding/logo-dark',
	favicon: '/branding/favicon'
})

/** Bundled Patrolli assets in `public/`, used when no branding file is configured. */
export const DEFAULT_BRANDING_ASSET_URLS: Readonly<Record<BrandingAssetName, string>> =
	Object.freeze({
		'logo-light': '/logo-light.svg',
		'logo-dark': '/logo-dark.svg',
		favicon: '/favicon.ico'
	})

/** Accepted file extensions and the content type each is served with. */
export const BRANDING_ASSET_MIME: Readonly<Record<string, string>> = Object.freeze({
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.ico': 'image/x-icon'
})

export const MAX_LOGO_BYTES = 1024 * 1024

export const MAX_FAVICON_BYTES = 256 * 1024
