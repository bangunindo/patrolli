// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { IBrandingConfig } from '@@/shared/types/branding.type'

export const DEFAULT_PRODUCT_NAME = 'Patrolli'

export const MAX_PRODUCT_NAME_LENGTH = 64

/** Placeholder replaced with the configured product name when UI text is rendered. */
export const PRODUCT_NAME_TOKEN = '{product}'

export const DEFAULT_BRANDING: Readonly<IBrandingConfig> = Object.freeze({
	product_name: DEFAULT_PRODUCT_NAME
})
