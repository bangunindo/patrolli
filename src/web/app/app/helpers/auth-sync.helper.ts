// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export const AUTH_SYNC_STORAGE_KEY = 'btj_auth_sync_meta'

export interface IAuthSyncMeta {
	tokenExpiresAt: number | null
	lastRefreshedAt: number | null
}

type AuthSyncEventType = 'token_updated' | 'logout'

interface IAuthSyncRecord extends IAuthSyncMeta {
	event?: AuthSyncEventType
	updatedAt?: number
}

function normalizeTimestamp(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function normalizeEventType(value: unknown): AuthSyncEventType | undefined {
	return value === 'token_updated' || value === 'logout' ? value : undefined
}

function parseRecord(raw: string | null): IAuthSyncRecord {
	if (!raw) {
		return { tokenExpiresAt: null, lastRefreshedAt: null }
	}
	try {
		const parsed = JSON.parse(raw)
		if (!parsed || typeof parsed !== 'object') {
			return { tokenExpiresAt: null, lastRefreshedAt: null }
		}
		const record = parsed as Record<string, unknown>
		const event = normalizeEventType(record.event)
		const updatedAt = normalizeTimestamp(record.updatedAt) ?? undefined
		return {
			tokenExpiresAt: normalizeTimestamp(record.tokenExpiresAt),
			lastRefreshedAt: normalizeTimestamp(record.lastRefreshedAt),
			...(event ? { event } : {}),
			...(updatedAt !== undefined ? { updatedAt } : {})
		}
	} catch {
		return { tokenExpiresAt: null, lastRefreshedAt: null }
	}
}

export function readAuthSyncMeta(): IAuthSyncMeta {
	if (typeof localStorage === 'undefined') {
		return { tokenExpiresAt: null, lastRefreshedAt: null }
	}
	try {
		const { tokenExpiresAt, lastRefreshedAt } = parseRecord(
			localStorage.getItem(AUTH_SYNC_STORAGE_KEY)
		)
		return { tokenExpiresAt, lastRefreshedAt }
	} catch {
		return { tokenExpiresAt: null, lastRefreshedAt: null }
	}
}

export function writeAuthSyncMeta(patch: Partial<IAuthSyncMeta>): IAuthSyncMeta {
	const current = readAuthSyncMeta()
	const next: IAuthSyncMeta = {
		tokenExpiresAt:
			patch.tokenExpiresAt !== undefined
				? normalizeTimestamp(patch.tokenExpiresAt)
				: current.tokenExpiresAt,
		lastRefreshedAt:
			patch.lastRefreshedAt !== undefined
				? normalizeTimestamp(patch.lastRefreshedAt)
				: current.lastRefreshedAt
	}

	const record: IAuthSyncRecord = {
		...next,
		event: 'token_updated',
		updatedAt: Date.now()
	}

	if (typeof localStorage !== 'undefined') {
		try {
			localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(record))
		} catch {
			// Ignore storage quota or private mode errors
		}
	}

	return next
}

export function clearAuthSyncMeta(): void {
	if (typeof localStorage === 'undefined') return
	try {
		const record: IAuthSyncRecord = {
			tokenExpiresAt: null,
			lastRefreshedAt: null,
			event: 'logout',
			updatedAt: Date.now()
		}
		localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(record))
	} catch {
		// Ignore storage errors
	}
}

export function subscribeAuthSync(handlers: {
	onTokenUpdated: (meta: IAuthSyncMeta) => void
	onLogout: () => void
}): () => void {
	const handleStorage = (event: StorageEvent) => {
		if (event.key !== AUTH_SYNC_STORAGE_KEY || !event.newValue) return
		const record = parseRecord(event.newValue)
		if (record.event === 'logout') {
			handlers.onLogout()
			return
		}
		if (record.event === 'token_updated') {
			handlers.onTokenUpdated({
				tokenExpiresAt: record.tokenExpiresAt,
				lastRefreshedAt: record.lastRefreshedAt
			})
		}
	}

	if (typeof window !== 'undefined') {
		window.addEventListener('storage', handleStorage)
	}

	return () => {
		if (typeof window !== 'undefined') {
			window.removeEventListener('storage', handleStorage)
		}
	}
}
