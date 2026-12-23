// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
	getBrandingConfig,
	parseBrandingConfig,
	rebrandErrorPayload
} from '@@/server/services/branding.service'
import { clearConfigFileCache } from '@@/server/services/config-file.service'
import { renderOidcErrorHtml, renderOidcSuccessHtml } from '@@/server/utils/auth-html'
import { DEFAULT_BRANDING } from '@@/shared/constants/branding.constant'
import { FAILURE_KIND_META_MAP } from '@@/shared/constants/items.constant'
import { brandFailureKindMeta, rebrandText, withProductName } from '@@/shared/utils/branding'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

describe('Branding config', () => {
	const originalEnv = process.env
	let tmpDir: string

	function useConfig(yaml: string): string {
		const file = path.join(tmpDir, `config-web-${Math.random().toString(36).slice(2)}.yaml`)
		fs.writeFileSync(file, yaml)
		process.env.CONFIG_FILE = file
		return file
	}

	beforeEach(() => {
		process.env = { ...originalEnv }
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-test-'))
		clearConfigFileCache()
	})

	afterEach(() => {
		process.env = originalEnv
		clearConfigFileCache()
		fs.rmSync(tmpDir, { recursive: true, force: true })
	})

	it('falls back to defaults when no branding section is configured', () => {
		useConfig("clusters:\n    - name: 'c1'\n      url: 'http://c1:8080'\n")
		expect(getBrandingConfig()).toEqual(DEFAULT_BRANDING)
	})

	it('falls back to defaults when the config file is missing', () => {
		process.env.CONFIG_FILE = path.join(tmpDir, 'does-not-exist.yaml')
		expect(getBrandingConfig()).toEqual(DEFAULT_BRANDING)
	})

	it('reads product_name from config-web.yaml', () => {
		useConfig("branding:\n    product_name: '  Acme Monitor  '\n")
		expect(getBrandingConfig()).toEqual({ product_name: 'Acme Monitor' })
	})

	it('picks up a changed product name without restart', () => {
		const file = useConfig("branding:\n    product_name: 'First'\n")
		expect(getBrandingConfig().product_name).toBe('First')
		fs.writeFileSync(file, "branding:\n    product_name: 'Second Name'\n")
		expect(getBrandingConfig().product_name).toBe('Second Name')
	})

	it('falls back for empty or whitespace product names', () => {
		expect(parseBrandingConfig({ branding: { product_name: '   ' } }).product_name).toBe(
			'Patrolli'
		)
		expect(parseBrandingConfig({ branding: { product_name: null } }).product_name).toBe(
			'Patrolli'
		)
		expect(parseBrandingConfig({ branding: 'oops' }).product_name).toBe('Patrolli')
	})

	it('caps product names at 64 characters', () => {
		const name = parseBrandingConfig({ branding: { product_name: 'x'.repeat(100) } })
		expect(name.product_name).toHaveLength(64)
	})
})

describe('Branding text helpers', () => {
	it('rewrites the default product name in upstream error payloads', () => {
		const payload = {
			status_code: 401,
			success: false,
			message: 'Patrolli says no',
			error: {
				title: 'Unauthorized',
				detail: 'No Patrolli account exists for this login.'
			}
		}
		rebrandErrorPayload(payload, 'Acme Monitor')
		expect(payload.error.detail).toBe('No Acme Monitor account exists for this login.')
		expect(payload.message).toBe('Acme Monitor says no')
	})

	it('leaves text unchanged when the product name is the default', () => {
		expect(rebrandText('No Patrolli account', 'Patrolli')).toBe('No Patrolli account')
	})

	it('does not rewrite lowercase identifiers such as hostnames', () => {
		expect(rebrandText('cluster patrolli1 unreachable', 'Acme')).toBe(
			'cluster patrolli1 unreachable'
		)
	})

	it('treats $ in product names literally', () => {
		expect(rebrandText('No Patrolli account', 'Cash$$ Co')).toBe('No Cash$$ Co account')
	})

	it('resolves {product} tokens and the Platform category in failure metadata', () => {
		const meta = brandFailureKindMeta(FAILURE_KIND_META_MAP.internal, 'Acme Monitor')
		expect(meta.label).toBe('Internal Acme Monitor Bug')
		expect(meta.hint).toContain('Internal Acme Monitor engine exception')
		expect(meta.categoryLabel).toBe('Acme Monitor')

		const target = brandFailureKindMeta(FAILURE_KIND_META_MAP.timeout, 'Acme Monitor')
		expect(target.categoryLabel).toBe('Target')
	})

	it('has no hardcoded product name left in failure or state metadata', () => {
		const texts = Object.values(FAILURE_KIND_META_MAP).flatMap((m) => [
			m.label,
			m.hint,
			m.category
		])
		for (const text of texts) {
			expect(text).not.toMatch(/patrolli/i)
		}
		expect(withProductName('{product} node', 'Acme')).toBe('Acme node')
	})
})

describe('SSO HTML pages', () => {
	it('shows the product name in the success page title and body', () => {
		const html = renderOidcSuccessHtml('/', 'Acme Monitor')
		expect(html).toContain('<title>Signing in… · Acme Monitor</title>')
		expect(html).toContain('<div class="product">Acme Monitor</div>')
		expect(html).not.toMatch(/patrolli/i)
	})

	it('shows the product name in the error page and rebrands the message', () => {
		const html = renderOidcErrorHtml('No Patrolli account exists for this login.', 'Acme')
		expect(html).toContain('<title>Sign-in failed · Acme</title>')
		expect(html).toContain('No Acme account exists for this login.')
		expect(html).not.toMatch(/patrolli/i)
	})

	it('escapes the product name', () => {
		const html = renderOidcErrorHtml('oops', '<script>alert("x")</script>')
		expect(html).not.toContain('<script>alert')
		expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
	})
})
