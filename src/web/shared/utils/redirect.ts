// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

function hasControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i)
		if (code <= 0x1f || code === 0x7f) return true
	}
	return false
}

function extractStringValue(raw: unknown): string {
	if (typeof raw === 'string') return raw.trim()
	if (Array.isArray(raw)) {
		const first = raw.find(
			(item): item is string => typeof item === 'string' && item.trim() !== ''
		)
		return first ? first.trim() : ''
	}
	return ''
}

export const MAX_REDIRECT_LENGTH = 2048

export function isAccountPath(pathname: string): boolean {
	const lower = pathname.toLowerCase()
	return lower === '/account' || lower.startsWith('/account/')
}

function isBlockedRedirectPathname(pathname: string): boolean {
	if (hasControlChars(pathname)) return true
	if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) {
		return true
	}

	const lowerPath = pathname.toLowerCase()
	return (
		lowerPath === '/' ||
		isAccountPath(lowerPath) ||
		lowerPath === '/auth' ||
		lowerPath.startsWith('/auth/') ||
		lowerPath === '/api' ||
		lowerPath.startsWith('/api/')
	)
}

export function sanitizeRedirectPath(raw: unknown): string | null {
	const candidate = extractStringValue(raw)
	if (!candidate || candidate.length > MAX_REDIRECT_LENGTH) return null
	if (hasControlChars(candidate)) return null
	if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) {
		return null
	}

	let parsed: URL
	try {
		parsed = new URL(candidate, 'http://localhost')
	} catch {
		return null
	}

	if (parsed.origin !== 'http://localhost') return null
	if (isBlockedRedirectPathname(parsed.pathname)) return null

	let decodedPathname: string
	try {
		decodedPathname = decodeURIComponent(parsed.pathname)
	} catch {
		return null
	}
	if (isBlockedRedirectPathname(decodedPathname)) return null

	const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`
	if (normalized.length > MAX_REDIRECT_LENGTH) return null
	return normalized
}

export function extractClusterFromRedirectPath(redirectPath: string | null): string | undefined {
	if (!redirectPath) return undefined
	try {
		const parsed = new URL(redirectPath, 'http://localhost')
		const cluster = parsed.searchParams.get('cluster')?.trim()
		return cluster || undefined
	} catch {
		return undefined
	}
}

export function buildLoginRedirectRoute(
	fullPath: unknown
): string | { path: string; query: { redirect: string } } {
	const safeRedirect = sanitizeRedirectPath(fullPath)
	if (!safeRedirect) {
		return '/account/login'
	}
	return {
		path: '/account/login',
		query: { redirect: safeRedirect }
	}
}
