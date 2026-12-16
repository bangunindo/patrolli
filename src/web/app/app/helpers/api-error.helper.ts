// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export function extractApiErrorMessage(error: unknown, fallback: string): string {
	const err = error as Record<string, any> | null | undefined
	const detail =
		err?.error?.detail ||
		err?.error?.title ||
		err?.data?.error?.detail ||
		err?.data?.error?.title ||
		err?.data?.message ||
		err?.response?.data?.error?.detail ||
		err?.response?.data?.error?.title ||
		err?.response?.data?.message ||
		err?.message
	return typeof detail === 'string' && detail.trim() ? detail.trim() : fallback
}
