// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs'
import path from 'node:path'
import {
	BRANDING_ASSET_MIME,
	DEFAULT_BRANDING,
	MAX_FAVICON_BYTES,
	MAX_LOGO_BYTES,
	MAX_PRODUCT_NAME_LENGTH
} from '@@/shared/constants/branding.constant'
import type {
	BrandingAssetName,
	IBrandingAssetPaths,
	IBrandingConfig
} from '@@/shared/types/branding.type'
import { rebrandText } from '@@/shared/utils/branding'
import { getAppConfigFileContent } from './cluster.service'

const brandingByParsedConfig = new WeakMap<object, IBrandingConfig>()
const assetPathsByParsedConfig = new WeakMap<object, IBrandingAssetPaths>()

function normalizeProductName(value: unknown): string {
	if (typeof value !== 'string' && typeof value !== 'number') {
		return DEFAULT_BRANDING.product_name
	}
	const trimmed = String(value).trim().slice(0, MAX_PRODUCT_NAME_LENGTH).trim()
	return trimmed || DEFAULT_BRANDING.product_name
}

export function parseBrandingConfig(raw: unknown): IBrandingConfig {
	return {
		product_name: normalizeProductName(getBrandingSection(raw).product_name)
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

export interface IResolvedBrandingAsset {
	filePath: string
	mime: string
	size: number
	mtimeMs: number
}

function getBrandingSection(raw: unknown): Record<string, unknown> {
	const branding =
		raw && typeof raw === 'object' ? (raw as Record<string, unknown>).branding : undefined
	return branding && typeof branding === 'object' ? (branding as Record<string, unknown>) : {}
}

function normalizeAssetPath(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined
	const trimmed = value.trim()
	if (!trimmed) return undefined
	return path.isAbsolute(trimmed) ? trimmed : path.resolve(process.cwd(), trimmed)
}

/** Reads `branding.logo.light`, `branding.logo.dark` and `branding.favicon`. */
export function parseBrandingAssetPaths(raw: unknown): IBrandingAssetPaths {
	const source = getBrandingSection(raw)
	const logo =
		source.logo && typeof source.logo === 'object'
			? (source.logo as Record<string, unknown>)
			: {}
	const paths: IBrandingAssetPaths = {}
	const light = normalizeAssetPath(logo.light)
	const dark = normalizeAssetPath(logo.dark)
	const favicon = normalizeAssetPath(source.favicon)
	if (light) paths.logo_light = light
	if (dark) paths.logo_dark = dark
	if (favicon) paths.favicon = favicon
	return paths
}

/** Branding file paths from config-web.yaml; empty when the file or the section is missing. */
export function getBrandingAssetPaths(configPath?: string): IBrandingAssetPaths {
	let parsed: unknown
	try {
		parsed = getAppConfigFileContent(configPath).parsed
	} catch {
		return {}
	}

	if (parsed === null || typeof parsed !== 'object') {
		return parseBrandingAssetPaths(parsed)
	}
	const cached = assetPathsByParsedConfig.get(parsed)
	if (cached) return cached
	const resolved = parseBrandingAssetPaths(parsed)
	assetPathsByParsedConfig.set(parsed, resolved)
	return resolved
}

const warnedAssetProblems = new Set<string>()

function warnAssetOnce(filePath: string, reason: string): void {
	const key = `${filePath}|${reason}`
	if (warnedAssetProblems.has(key)) return
	warnedAssetProblems.add(key)
	console.warn(
		`[Patrolli-FE Branding] Ignoring "${filePath}": ${reason}. Using the default instead.`
	)
}

/** Clears the warned-once memory, so tests can assert warnings independently. */
export function resetBrandingAssetWarnings(): void {
	warnedAssetProblems.clear()
}

function configuredAssetPath(
	name: BrandingAssetName,
	paths: IBrandingAssetPaths
): string | undefined {
	switch (name) {
		case 'logo-light':
			return paths.logo_light
		case 'logo-dark':
			return paths.logo_dark || paths.logo_light
		case 'favicon':
			return paths.favicon
	}
}

/**
 * Finds the operator's file for a branding slot. Returns null, so the caller serves the
 * bundled default, when nothing is configured or the file is missing, too large or of an
 * unsupported type. The file is checked on every call, so replacing it needs no restart.
 */
export function resolveBrandingAsset(
	name: BrandingAssetName,
	configPath?: string
): IResolvedBrandingAsset | null {
	const filePath = configuredAssetPath(name, getBrandingAssetPaths(configPath))
	if (!filePath) return null

	const mime = BRANDING_ASSET_MIME[path.extname(filePath).toLowerCase()]
	if (!mime) {
		warnAssetOnce(
			filePath,
			`unsupported file type (use ${Object.keys(BRANDING_ASSET_MIME).join(', ')})`
		)
		return null
	}

	let stat: fs.Stats
	try {
		stat = fs.statSync(filePath)
	} catch {
		warnAssetOnce(filePath, 'file not found')
		return null
	}
	if (!stat.isFile()) {
		warnAssetOnce(filePath, 'not a regular file')
		return null
	}

	const maxBytes = name === 'favicon' ? MAX_FAVICON_BYTES : MAX_LOGO_BYTES
	if (stat.size > maxBytes) {
		warnAssetOnce(filePath, `file is larger than ${Math.round(maxBytes / 1024)} KB`)
		return null
	}

	return { filePath, mime, size: stat.size, mtimeMs: stat.mtimeMs }
}
