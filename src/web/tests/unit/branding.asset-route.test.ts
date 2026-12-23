// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp, createRouter, toWebHandler } from 'h3'
import brandingAssetHandler from '@@/server/routes/branding/[asset].get'
import { resetBrandingAssetWarnings } from '@@/server/services/branding.service'
import { clearConfigFileCache } from '@@/server/services/config-file.service'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('GET /branding/:asset', () => {
	const originalEnv = process.env
	let tmpDir: string
	let handle: (request: Request) => Promise<Response>

	function useConfig(yaml: string): void {
		const file = path.join(tmpDir, 'config-web.yaml')
		fs.writeFileSync(file, yaml)
		process.env.CONFIG_FILE = file
	}

	function writeAsset(name: string, content: string | Buffer): string {
		const file = path.join(tmpDir, name)
		fs.writeFileSync(file, content)
		return file.replace(/\\/g, '/')
	}

	function get(asset: string, headers: Record<string, string> = {}): Promise<Response> {
		return handle(new Request(`http://localhost/branding/${asset}`, { headers }))
	}

	beforeEach(() => {
		process.env = { ...originalEnv }
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-route-'))
		clearConfigFileCache()
		resetBrandingAssetWarnings()
		const app = createApp()
		app.use(createRouter().get('/branding/:asset', brandingAssetHandler))
		handle = toWebHandler(app)
	})

	afterEach(() => {
		process.env = originalEnv
		clearConfigFileCache()
		vi.restoreAllMocks()
		fs.rmSync(tmpDir, { recursive: true, force: true })
	})

	it('serves the configured SVG logo with a sandboxing CSP', async () => {
		const light = writeAsset('light.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
		useConfig(`branding:\n    logo:\n        light: '${light}'\n`)

		const res = await get('logo-light')
		expect(res.status).toBe(200)
		expect(res.headers.get('content-type')).toBe('image/svg+xml')
		expect(res.headers.get('cache-control')).toBe('no-cache')
		expect(res.headers.get('x-content-type-options')).toBe('nosniff')
		expect(res.headers.get('content-security-policy')).toContain('sandbox')
		expect(res.headers.get('etag')).toMatch(/^W\/".+"$/)
		expect(await res.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>')
	})

	it('serves a PNG favicon as bytes without the SVG CSP', async () => {
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
		const icon = writeAsset('icon.png', png)
		useConfig(`branding:\n    favicon: '${icon}'\n`)

		const res = await get('favicon')
		expect(res.status).toBe(200)
		expect(res.headers.get('content-type')).toBe('image/png')
		expect(res.headers.get('content-security-policy')).toBeNull()
		expect(Buffer.from(await res.arrayBuffer())).toEqual(png)
	})

	it('answers 304 when the ETag still matches', async () => {
		const light = writeAsset('light.svg', '<svg/>')
		useConfig(`branding:\n    logo:\n        light: '${light}'\n`)

		const first = await get('logo-light')
		const etag = first.headers.get('etag') as string
		const second = await get('logo-light', { 'if-none-match': etag })
		expect(second.status).toBe(304)
	})

	it('redirects to the bundled Patrolli assets when no branding is set', async () => {
		useConfig("clusters:\n    - name: 'c1'\n      url: 'http://c1:8080'\n")

		const cases: Array<[string, string]> = [
			['logo-light', '/logo-light.svg'],
			['logo-dark', '/logo-dark.svg'],
			['favicon', '/favicon.ico']
		]
		for (const [asset, target] of cases) {
			const res = await get(asset)
			expect(res.status).toBe(302)
			expect(res.headers.get('location')).toBe(target)
			expect(res.headers.get('cache-control')).toBe('no-cache')
		}
	})

	it('redirects to the default when the configured file is missing', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		useConfig(`branding:\n    favicon: '${tmpDir.replace(/\\/g, '/')}/missing.ico'\n`)

		const res = await get('favicon')
		expect(res.status).toBe(302)
		expect(res.headers.get('location')).toBe('/favicon.ico')
	})

	it('returns 404 for an unknown asset name', async () => {
		useConfig('branding: {}\n')
		const res = await get('config-web.yaml')
		expect(res.status).toBe(404)
	})
})
