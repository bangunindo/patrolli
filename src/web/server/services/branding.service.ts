// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_BRANDING, MAX_PRODUCT_NAME_LENGTH } from '@@/shared/constants/branding.constant'
import type { IBrandingConfig } from '@@/shared/types/branding.type'
import { rebrandText } from '@@/shared/utils/branding'
import { getAppConfigFileContent } from './cluster.service'

const brandingByParsedConfig = new WeakMap<object, IBrandingConfig>()

function normalizeProductName(value: unknown): string {
	if (typeof value !== 'string' && typeof value !== 'number') {
		return DEFAULT_BRANDING.product_name
	}
	const trimmed = String(value).trim().slice(0, MAX_PRODUCT_NAME_LENGTH).trim()
	return trimmed || DEFAULT_BRANDING.product_name
}

export function parseBrandingConfig(raw: unknown): IBrandingConfig {
	const branding =
		raw && typeof raw === 'object' ? (raw as Record<string, unknown>).branding : undefined
	const source =
		branding && typeof branding === 'object' ? (branding as Record<string, unknown>) : {}
	return {
		product_name: normalizeProductName(source.product_name)
	}
}

/**
 * Reads `branding` from config-web.yaml. Falls back to the defaults when the file
 * or the section is missing, so branding never blocks rendering a page.
 */
export function getBrandingConfig(configPath?: string): IBrandingConfig {
	let parsed: unknown
	try {
		parsed = getAppConfigFileContent(configPath).parsed
	} catch {
		return { ...DEFAULT_BRANDING }
	}

	if (parsed === null || typeof parsed !== 'object') {
		return parseBrandingConfig(parsed)
	}
	const cached = brandingByParsedConfig.get(parsed)
	if (cached) return cached
	const resolved = parseBrandingConfig(parsed)
	brandingByParsedConfig.set(parsed, resolved)
	return resolved
}

export function getProductName(configPath?: string): string {
	return getBrandingConfig(configPath).product_name
}

/**
 * Rewrites the built-in product name in an upstream error payload
 * (`{ error: { title, detail } }` or `{ message }`) in place.
 */
export function rebrandErrorPayload<T>(data: T, productName: string = getProductName()): T {
	if (!data || typeof data !== 'object') return data
	const payload = data as Record<string, any>
	if (typeof payload.message === 'string') {
		payload.message = rebrandText(payload.message, productName)
	}
	const error = payload.error
	if (error && typeof error === 'object') {
		if (typeof error.title === 'string') error.title = rebrandText(error.title, productName)
		if (typeof error.detail === 'string') error.detail = rebrandText(error.detail, productName)
	}
	return data
}
