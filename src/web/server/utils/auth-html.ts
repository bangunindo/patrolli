// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { BRANDING_ASSET_URLS, DEFAULT_PRODUCT_NAME } from '@@/shared/constants/branding.constant'
import { rebrandText } from '@@/shared/utils/branding'
import { sanitizeRedirectPath } from '@@/shared/utils/redirect'

const FAVICON_URL = BRANDING_ASSET_URLS.favicon
const LOGO_URL = BRANDING_ASSET_URLS['logo-light']

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;')
}

export function renderOidcSuccessHtml(
	redirectPath = '/',
	productName: string = DEFAULT_PRODUCT_NAME
): string {
	const safeProductName = escapeHtml(productName)
	const safeTarget = sanitizeRedirectPath(redirectPath) ?? '/'
	const serializedTarget = JSON.stringify(safeTarget)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029')
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="icon" href="${FAVICON_URL}">
	<title>Signing in… · ${safeProductName}</title>
	<style>
		body {
			font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
			display: flex;
			align-items: center;
			justify-content: center;
			min-height: 100vh;
			margin: 0;
			background: #f8fafc;
			color: #1e293b;
		}
		.card {
			text-align: center;
			padding: 2.5rem;
			background: white;
			border-radius: 12px;
			box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);
			max-width: 400px;
			width: 90%;
		}
		.spinner {
			width: 40px;
			height: 40px;
			border: 4px solid #e2e8f0;
			border-top-color: #3b82f6;
			border-radius: 50%;
			animation: spin 0.8s linear infinite;
			margin: 0 auto 1.5rem;
		}
		@keyframes spin {
			to { transform: rotate(360deg); }
		}
		.logo { display: block; height: 24px; width: auto; max-width: 160px; object-fit: contain; margin: 0 auto 0.75rem; }
		.product { margin: 0 0 0.75rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; }
		h2 { margin: 0 0 0.5rem; font-size: 1.25rem; }
		p { margin: 0; color: #64748b; font-size: 0.875rem; }
	</style>
</head>
<body>
	<div class="card">
		<div class="spinner"></div>
		<img class="logo" src="${LOGO_URL}" alt="${safeProductName}">
		<div class="product">${safeProductName}</div>
		<h2>Authenticating...</h2>
		<p>Please wait while we redirect you to your dashboard.</p>
	</div>
	<script>
		window.location.replace(${serializedTarget});
	</script>
</body>
</html>`
}

export function renderOidcErrorHtml(
	errorMessage: string,
	productName: string = DEFAULT_PRODUCT_NAME
): string {
	const sanitized = escapeHtml(rebrandText(errorMessage, productName))
	const safeProductName = escapeHtml(productName)

	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="icon" href="${FAVICON_URL}">
	<title>Sign-in failed · ${safeProductName}</title>
	<style>
		body {
			font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
			display: flex;
			align-items: center;
			justify-content: center;
			min-height: 100vh;
			margin: 0;
			background: #f8fafc;
			color: #1e293b;
		}
		.card {
			text-align: center;
			padding: 2.5rem;
			background: white;
			border-radius: 12px;
			box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);
			max-width: 420px;
			width: 90%;
		}
		.icon {
			width: 48px;
			height: 48px;
			background: #fee2e2;
			color: #ef4444;
			border-radius: 50%;
			display: flex;
			align-items: center;
			justify-content: center;
			margin: 0 auto 1.25rem;
			font-size: 1.5rem;
			font-weight: bold;
		}
		.logo { display: block; height: 24px; width: auto; max-width: 160px; object-fit: contain; margin: 0 auto 0.75rem; }
		.product { margin: 0 0 0.75rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; }
		h2 { margin: 0 0 0.5rem; font-size: 1.25rem; color: #dc2626; }
		p { margin: 0 0 1.5rem; color: #475569; font-size: 0.875rem; word-break: break-word; }
		a {
			display: block;
			padding: 0.75rem 1.5rem;
			background: #3b82f6;
			color: white;
			text-decoration: none;
			border-radius: 6px;
			font-weight: 500;
			font-size: 0.875rem;
		}
		a:hover { background: #2563eb; }
	</style>
</head>
<body>
	<div class="card">
		<div class="icon">✕</div>
		<img class="logo" src="${LOGO_URL}" alt="${safeProductName}">
		<div class="product">${safeProductName}</div>
		<h2>Login Failed</h2>
		<p>${sanitized}</p>
		<a href="/account/login">Back to Login</a>
	</div>
</body>
</html>`
}
