// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_PRODUCT_NAME, PRODUCT_NAME_TOKEN } from '@@/shared/constants/branding.constant'

/** Replaces every `{product}` token in UI text with the configured product name. */
export function withProductName(text: string, productName: string): string {
	return text.split(PRODUCT_NAME_TOKEN).join(productName || DEFAULT_PRODUCT_NAME)
}

/** Resolves `{product}` tokens and the 'Platform' category of a failure-kind meta for display. */
export function brandFailureKindMeta<T extends { label: string; category: string; hint: string }>(
	meta: T,
	productName: string
): T & { categoryLabel: string } {
	return {
		...meta,
		label: withProductName(meta.label, productName),
		hint: withProductName(meta.hint, productName),
		categoryLabel:
			meta.category === 'Platform' ? productName || DEFAULT_PRODUCT_NAME : meta.category
	}
}

const DEFAULT_PRODUCT_NAME_PATTERN = new RegExp(`\\b${DEFAULT_PRODUCT_NAME}\\b`, 'g')

/** Replaces the built-in product name in text from upstream services (e.g. core API errors). */
export function rebrandText(text: string, productName: string): string {
	if (!text || !productName || productName === DEFAULT_PRODUCT_NAME) return text
	return text.replace(DEFAULT_PRODUCT_NAME_PATTERN, () => productName)
}
