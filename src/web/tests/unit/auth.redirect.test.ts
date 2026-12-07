// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest'
import {
	buildLoginRedirectRoute,
	extractClusterFromRedirectPath,
	isAccountPath,
	sanitizeRedirectPath
} from '@@/shared/utils/redirect'
import { renderOidcSuccessHtml } from '@@/server/utils/auth-html'

describe('shared/utils/redirect', () => {
	it('accepts valid internal paths with query parameters and hash', () => {
		expect(
			sanitizeRedirectPath(
				'/configuration/item?cluster=cluster-a&adm_status=1&types=http,snmp'
			)
		).toBe('/configuration/item?cluster=cluster-a&adm_status=1&types=http,snmp')

		expect(sanitizeRedirectPath('/pipeline?name=edge#top')).toBe('/pipeline?name=edge#top')
	})

	it('rejects external URLs, protocol-relative URLs, dot-segment bypasses, backslashes, control chars, oversized paths, and auth/api routes', () => {
		expect(sanitizeRedirectPath('https://evil.com/phish')).toBeNull()
		expect(sanitizeRedirectPath('http://localhost/configuration/host')).toBeNull()
		expect(sanitizeRedirectPath('//evil.com/path')).toBeNull()
		expect(sanitizeRedirectPath('/.//evil.com/path')).toBeNull()
		expect(sanitizeRedirectPath('/a/..//evil.com/path')).toBeNull()
		expect(sanitizeRedirectPath('/account/..//evil.com')).toBeNull()
		expect(sanitizeRedirectPath('/\\evil.com/path')).toBeNull()
		expect(sanitizeRedirectPath('/configuration\\host')).toBeNull()
		expect(sanitizeRedirectPath('javascript:alert(1)')).toBeNull()
		expect(sanitizeRedirectPath('/configuration/host\nLocation: evil')).toBeNull()
		expect(sanitizeRedirectPath('/')).toBeNull()
		expect(sanitizeRedirectPath('/account')).toBeNull()
		expect(sanitizeRedirectPath('/account/login')).toBeNull()
		expect(sanitizeRedirectPath('/Account/Login')).toBeNull()
		expect(sanitizeRedirectPath('/account/login?redirect=/configuration/host')).toBeNull()
		expect(sanitizeRedirectPath('/auth')).toBeNull()
		expect(sanitizeRedirectPath('/auth/oidc/callback?code=123')).toBeNull()
		expect(sanitizeRedirectPath('/AUTH/oidc/callback')).toBeNull()
		expect(sanitizeRedirectPath('/api')).toBeNull()
		expect(sanitizeRedirectPath('/api/auth/oidc/login')).toBeNull()
		expect(sanitizeRedirectPath('/%61ccount/login')).toBeNull()
		expect(sanitizeRedirectPath('/%61pi/auth/logout')).toBeNull()
		expect(sanitizeRedirectPath('/%61uth/oidc/callback')).toBeNull()
		expect(sanitizeRedirectPath('/account%2flogin')).toBeNull()
		expect(sanitizeRedirectPath('/%2f/evil.com')).toBeNull()
		expect(sanitizeRedirectPath('/%5cevil.com')).toBeNull()
		expect(sanitizeRedirectPath('/%0d%0a')).toBeNull()
		expect(sanitizeRedirectPath('/%E0%A4%A')).toBeNull()
		expect(sanitizeRedirectPath(['https://evil.com', '/configuration/host'])).toBeNull()
		expect(sanitizeRedirectPath(`/configuration/item?name=${'a'.repeat(2100)}`)).toBeNull()
		expect(sanitizeRedirectPath('')).toBeNull()
		expect(sanitizeRedirectPath(undefined)).toBeNull()
	})

	it('checks /account path segment boundaries accurately', () => {
		expect(isAccountPath('/account')).toBe(true)
		expect(isAccountPath('/account/login')).toBe(true)
		expect(isAccountPath('/Account/Reset')).toBe(true)
		expect(isAccountPath('/accounts')).toBe(false)
		expect(isAccountPath('/accounting/reports')).toBe(false)
	})

	it('extracts cluster query parameter from sanitized redirect path', () => {
		expect(
			extractClusterFromRedirectPath('/configuration/item?cluster=cluster-b&adm_status=1')
		).toBe('cluster-b')
		expect(extractClusterFromRedirectPath('/configuration/item?adm_status=1')).toBeUndefined()
		expect(extractClusterFromRedirectPath(null)).toBeUndefined()
	})

	it('builds login redirect route with query only for valid targets', () => {
		expect(buildLoginRedirectRoute('/configuration/host?cluster=a&name=web')).toEqual({
			path: '/account/login',
			query: { redirect: '/configuration/host?cluster=a&name=web' }
		})
		expect(buildLoginRedirectRoute('/')).toBe('/account/login')
		expect(buildLoginRedirectRoute('https://evil.com')).toBe('/account/login')
	})
})

describe('renderOidcSuccessHtml', () => {
	it('embeds sanitized internal redirect path safely', () => {
		const html = renderOidcSuccessHtml('/configuration/item?cluster=a&adm_status=1')
		expect(html).toContain(
			'window.location.replace("/configuration/item?cluster=a&adm_status=1");'
		)
	})

	it('falls back to root for invalid or external redirect paths', () => {
		const html = renderOidcSuccessHtml('https://evil.com/steal')
		expect(html).toContain('window.location.replace("/");')

		const dotSegmentHtml = renderOidcSuccessHtml('/.//evil.com')
		expect(dotSegmentHtml).toContain('window.location.replace("/");')
	})

	it('escapes script breakout characters in redirect query parameters', () => {
		const html = renderOidcSuccessHtml('/configuration/item?name=</script><script>alert(1)')
		expect(html).not.toContain('</script><script>')
		expect(html).toContain(
			'window.location.replace("/configuration/item?name=%3C/script%3E%3Cscript%3Ealert(1)");'
		)
	})
})
