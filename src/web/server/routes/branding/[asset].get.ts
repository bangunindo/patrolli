// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs'
import {
	createError,
	defineEventHandler,
	getRequestHeader,
	getRouterParam,
	removeResponseHeader,
	sendRedirect,
	setResponseHeader,
	setResponseStatus
} from 'h3'
import { resolveBrandingAsset } from '@@/server/services/branding.service'
import {
	BRANDING_ASSET_NAMES,
	DEFAULT_BRANDING_ASSET_URLS
} from '@@/shared/constants/branding.constant'
import type { BrandingAssetName } from '@@/shared/types/branding.type'

/** Blocks scripts and external loads if an SVG is opened directly rather than through <img>. */
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

function isBrandingAssetName(value: unknown): value is BrandingAssetName {
	return typeof value === 'string' && (BRANDING_ASSET_NAMES as readonly string[]).includes(value)
}

/**
 * Serves the operator's logo or favicon from the path set in config-web.yaml (`branding.logo`,
 * `branding.favicon`), or redirects to the bundled Patrolli asset when none is usable.
 */
export default defineEventHandler(async (event) => {
	const name = getRouterParam(event, 'asset')
	if (!isBrandingAssetName(name)) {
		throw createError({ statusCode: 404, statusMessage: 'Not Found' })
	}

	setResponseHeader(event, 'cache-control', 'no-cache')

	const asset = resolveBrandingAsset(name)
	if (!asset) {
		return sendRedirect(event, DEFAULT_BRANDING_ASSET_URLS[name], 302)
	}

	const etag = `W/"${asset.size.toString(16)}-${Math.floor(asset.mtimeMs).toString(16)}"`
	setResponseHeader(event, 'etag', etag)
	if (getRequestHeader(event, 'if-none-match') === etag) {
		setResponseStatus(event, 304)
		return null
	}

	let body: Buffer
	try {
		body = await fs.promises.readFile(asset.filePath)
	} catch {
		removeResponseHeader(event, 'etag')
		return sendRedirect(event, DEFAULT_BRANDING_ASSET_URLS[name], 302)
	}

	setResponseHeader(event, 'content-type', asset.mime)
	setResponseHeader(event, 'x-content-type-options', 'nosniff')
	if (asset.mime === 'image/svg+xml') {
		setResponseHeader(event, 'content-security-policy', SVG_CSP)
	}
	return body
})
