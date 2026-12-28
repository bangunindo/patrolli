// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { AxiosRequestConfig } from 'axios'
import pipelinesApi from '@/app/api/pipelines.api'
import usersApi from '@/app/api/users.api'
import { makeClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { permissionsForRole } from '@/app/helpers/pipeline-permission.helper'
import { useAuthStore } from '@/stores/auth.store'
import type { IPipelineMember, PipelineMemberRole } from '@@/shared/types/pipeline-access.type'

const REQUEST_CONFIG: AxiosRequestConfig = {
	suppressSuccessToast: true,
	suppressErrorToast: true,
	rethrowErrors: true
}

// These cluster roles can do everything on every pipeline, even when also invited.
const FULL_ACCESS_ROLES = ['admin', 'superadmin']

interface ILoadState {
	lastSeq: number
	storedSeq: number
	pending: Set<Promise<PipelineMemberRole | null>>
}

/**
 * The caller's role per pipeline, taken from its invitations. Only a UI hint: core still
 * enforces access, so an unknown role shows every action.
 */
export const usePipelinePermissionStore = defineStore('pipelinePermission', () => {
	const authStore = useAuthStore()
	/** Null means full access: core hides the pipeline from anyone else without an invitation. */
	const roles = ref<Record<string, PipelineMemberRole | null>>({})
	const loads = new Map<string, ILoadState>()

	/**
	 * An SSO token does not carry the local user id, and its names may differ from the local
	 * username. Core shows `sso_linked` only for the caller's own account, except to
	 * administrators, who see it for everyone.
	 */
	async function findSsoInvitation(
		invitations: IPipelineMember[],
		clusterURLs?: string[]
	): Promise<IPipelineMember | undefined> {
		const ids = invitations.map((i) => i.user_id)
		const res = await usersApi.getUsers(
			{ user_ids: ids, limit: ids.length },
			clusterURLs,
			REQUEST_CONFIG
		)
		const accounts = (res?.data?.users ?? []).filter((u) => ids.includes(u.user_id))
		const visible = accounts.filter((u) => typeof u.sso_linked === 'boolean')
		// An administrator has full access, whether or not an invitation is theirs.
		if (visible.length > 1) return undefined
		const own = visible.find((u) => u.sso_linked)
		if (!own) {
			// The missing one may be the caller's own account.
			if (accounts.length < ids.length) throw new Error('Invited accounts are incomplete')
			return undefined
		}
		if (accounts.length === 1) {
			// A single account does not tell its owner from an administrator.
			const everyone = await usersApi.getUsers({ limit: 2 }, clusterURLs, REQUEST_CONFIG)
			if (!everyone?.data?.users) throw new Error('Users are not available')
			const seesEveryone = everyone.data.users.some(
				(u) => u.user_id !== own.user_id && typeof u.sso_linked === 'boolean'
			)
			if (seesEveryone) return undefined
		}
		return invitations.find((i) => i.user_id === own.user_id)
	}

	async function resolveRole(
		id: string,
		clusterURLs?: string[],
		invitations?: IPipelineMember[]
	): Promise<PipelineMemberRole | null> {
		let list = invitations
		if (!list) {
			const res = await pipelinesApi.getPipelineInvitations(id, clusterURLs, REQUEST_CONFIG)
			list = res?.data?.invitations ?? []
		}
		if (list.length === 0) return null
		// After a page reload the pipeline can load before the user does.
		const user = authStore.user ?? (await authStore.ensureCurrentUser())
		if (!user) throw new Error('Current user is not available')
		const invitation = list.find((i) => i.user_id === user.sub)
		if (!invitation) {
			return (await findSsoInvitation(list, clusterURLs))?.role ?? null
		}
		try {
			const res = await usersApi.getUserById(invitation.user_id, clusterURLs, REQUEST_CONFIG)
			const clusterRole = res?.data?.role_name?.toLowerCase() ?? ''
			return FULL_ACCESS_ROLES.includes(clusterRole) ? null : invitation.role
		} catch {
			// The invitation alone still tells the pipeline role.
			return invitation.role
		}
	}

	/** Pass `invitations` when they are already loaded, to skip the request. */
	async function load(
		id: string,
		cluster?: string | null,
		invitations?: IPipelineMember[]
	): Promise<PipelineMemberRole | null> {
		const key = makeClusterCompositeKey(id, cluster)
		const state = loads.get(key) ?? { lastSeq: 0, storedSeq: 0, pending: new Set() }
		loads.set(key, state)
		const seq = ++state.lastSeq
		const olderLoads = [...state.pending]

		async function run() {
			let role: PipelineMemberRole | null
			try {
				role = await resolveRole(id, cluster ? [cluster] : undefined, invitations)
			} catch {
				// An older load may still tell the role. Without one, keep the known role, so
				// actions that are known to be denied do not come back.
				await Promise.all(olderLoads)
				role = roles.value[key] ?? null
				if (seq !== state.lastSeq) return role
			}
			// Skip when the store was cleared or a newer load already stored its role.
			if (loads.get(key) === state && seq > state.storedSeq) {
				state.storedSeq = seq
				roles.value[key] = role
			}
			return role
		}

		const promise = run()
		state.pending.add(promise)
		try {
			return await promise
		} finally {
			state.pending.delete(promise)
		}
	}

	function isLoaded(id: string, cluster?: string | null) {
		return makeClusterCompositeKey(id, cluster) in roles.value
	}

	function permissionsFor(id: string, cluster?: string | null) {
		return permissionsForRole(roles.value[makeClusterCompositeKey(id, cluster)] ?? null)
	}

	function clear() {
		loads.clear()
		roles.value = {}
	}

	return { load, isLoaded, permissionsFor, clear }
})
