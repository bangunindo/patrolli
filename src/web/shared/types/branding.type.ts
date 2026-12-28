// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export interface IBrandingConfig {
	product_name: string
}

export type BrandingAssetName = 'logo-light' | 'logo-dark' | 'favicon'

/** Absolute paths of operator-supplied branding files. Server-only: never sent to the client. */
export interface IBrandingAssetPaths {
	logo_light?: string
	logo_dark?: string
	favicon?: string
}
