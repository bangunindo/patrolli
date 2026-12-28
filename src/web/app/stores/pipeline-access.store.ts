// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AxiosRequestConfig } from 'axios'
import pipelinesApi from '@/app/api/pipelines.api'
import usersApi from '@/app/api/users.api'
import { permissionsForRole } from '@/app/helpers/pipeline-permission.helper'
import { usePipelinePermissionStore } from '@/stores/pipeline-permission.store'
import type { PatchPipelineInvitationsRequest } from '@@/shared/generated/patrolliAPI.schemas.type'
import type {
	IPipelineAccess,
	IPipelineAccessUser,
	PipelineMemberRole
} from '@@/shared/types/pipeline-access.type'

// The access modal shows its own toasts and inline errors, so skip the global ones
// and rethrow so the store can read the error detail.
const REQUEST_CONFIG: AxiosRequestConfig = {
	suppressSuccessToast: true,
	suppressErrorToast: true,
	rethrowErrors: true
}

function extractErrorMessage(err: any, fallback: string): string {
	return err?.data?.error?.detail || err?.data?.error?.title || err?.message || fallback
}

export const usePipelineAccessStore = defineStore('pipelineAccess', () => {
	const permissionStore = usePipelinePermissionStore()
	const pipelineId = ref<string | null>(null)
	const clusterUrl = ref<string | undefined>(undefined)
	const access = ref<IPipelineAccess | null>(null)
	const callerRole = ref<PipelineMemberRole | null>(null)
	const selectedIds = ref<string[]>([])
	const error = ref<string | null>(null)
	/** The user that made core reject the last batch, when it names one. */
	const errorUserId = ref<string | null>(null)
	/** True once a write succeeded since the pipeline was opened. */
	const hasChanges = ref(false)
	/** True when core no longer shows the pipeline to the caller. */
	const accessLost = ref(false)
	const loading = reactive({ fetch: false, mutate: false })

	// Ignores responses for a pipeline that is no longer open.
	let requestToken = 0
	// Only a successful lookup, so a failed one is tried again on the next reload.
	let knownOwner: IPipelineAccessUser | null = null

	const owner = computed(() => access.value?.owner ?? null)
	const members = computed(() => access.value?.members ?? [])
	const permissions = computed(() => permissionsForRole(callerRole.value))
	const canInvite = computed(() => access.value !== null && permissions.value.canInvite)
	const canManageInvitations = computed(
		() => access.value !== null && permissions.value.canManageInvitations
	)
	const canTransfer = computed(() => access.value !== null && permissions.value.canTransfer)
	const memberCount = computed(() => members.value.length)
	const selectedCount = computed(() => selectedIds.value.length)
	const memberIds = computed(() => new Set(members.value.map((m) => m.user_id)))

	function clusterURLs() {
		return clusterUrl.value ? [clusterUrl.value] : undefined
	}

	function reset() {
		requestToken++
		knownOwner = null
		pipelineId.value = null
		clusterUrl.value = undefined
		access.value = null
		callerRole.value = null
		selectedIds.value = []
		error.value = null
		errorUserId.value = null
		hasChanges.value = false
		accessLost.value = false
		loading.fetch = false
		loading.mutate = false
	}

	function applyAccess(data: IPipelineAccess, role: PipelineMemberRole | null) {
		callerRole.value = role
		access.value = data
		const ids = new Set(
			permissionsForRole(role).canManageInvitations ? data.members.map((m) => m.user_id) : []
		)
		selectedIds.value = selectedIds.value.filter((id) => ids.has(id))
	}

	async function loadOwner(ownerId?: string | null): Promise<IPipelineAccessUser | null> {
		if (!ownerId) return null
		if (knownOwner?.user_id === ownerId) return knownOwner
		const token = requestToken
		try {
			const res = await usersApi.getUserById(ownerId, clusterURLs(), REQUEST_CONFIG)
			if (res?.data) {
				if (token === requestToken) knownOwner = res.data
				return res.data
			}
		} catch {
			// The member list is still useful without the owner's name.
		}
		return { user_id: ownerId, username: ownerId }
	}

	async function loadAccess(id: string) {
		const [detail, invitations] = await Promise.all([
			pipelinesApi.getPipelineById(id, clusterURLs(), REQUEST_CONFIG),
			pipelinesApi.getPipelineInvitations(id, clusterURLs(), REQUEST_CONFIG)
		])
		if (!detail?.data || !invitations?.data) throw { data: detail?.data ? invitations : detail }
		const members = invitations.data.invitations
		const [owner, role] = await Promise.all([
			loadOwner(detail.data.owner_user_id),
			permissionStore.load(id, clusterUrl.value, members)
		])
		return { data: { owner, members }, role }
	}

	async function fetchAccess(): Promise<boolean> {
		if (!pipelineId.value) return false
		const token = requestToken
		loading.fetch = true
		error.value = null
		try {
			const { data, role } = await loadAccess(pipelineId.value)
			if (token !== requestToken) return false
			applyAccess(data, role)
			accessLost.value = false
			return true
		} catch (err: any) {
			if (token === requestToken) {
				// Other errors do not tell whether the caller still has access.
				if (err?.status === 404) accessLost.value = true
				// Do not keep showing a member list that may be outdated.
				access.value = null
				error.value = extractErrorMessage(err, 'Failed to load pipeline access')
			}
			return false
		} finally {
			if (token === requestToken) loading.fetch = false
		}
	}

	async function open(id: string, cluster?: string): Promise<boolean> {
		reset()
		pipelineId.value = id
		clusterUrl.value = cluster
		return fetchAccess()
	}

	async function mutate(
		fallback: string,
		request: (id: string) => Promise<void>
	): Promise<boolean> {
		if (!pipelineId.value) return false
		const token = requestToken
		loading.mutate = true
		error.value = null
		errorUserId.value = null
		try {
			await request(pipelineId.value)
			if (token === requestToken) {
				hasChanges.value = true
				await fetchAccess()
			}
			// The change is saved even if the modal was closed meanwhile.
			return true
		} catch (err: any) {
			// 404 and 409 mean the member list changed since it was loaded.
			if (token === requestToken && [404, 409].includes(err?.status)) await fetchAccess()
			if (token !== requestToken) return false
			error.value = extractErrorMessage(err, fallback)
			errorUserId.value = err?.data?.error?.data?.user_id ?? null
			return false
		} finally {
			if (token === requestToken) loading.mutate = false
		}
	}

	function patchInvitations(fallback: string, payload: PatchPipelineInvitationsRequest) {
		return mutate(fallback, (id) =>
			pipelinesApi.patchPipelineInvitations(id, payload, clusterURLs(), REQUEST_CONFIG)
		)
	}

	function inviteMembers(userIds: string[], role: PipelineMemberRole) {
		return patchInvitations('Failed to invite users', {
			add: userIds.map((user_id) => ({ user_id, role }))
		})
	}

	function updateMemberRoles(userIds: string[], role: PipelineMemberRole) {
		return patchInvitations('Failed to update roles', {
			update: userIds.map((user_id) => ({ user_id, role }))
		})
	}

	function removeMembers(userIds: string[]) {
		return patchInvitations('Failed to remove users', { remove: userIds })
	}

	function transferOwnership(userId: string) {
		return mutate('Failed to transfer ownership', (id) =>
			pipelinesApi.transferPipelineOwnership(
				id,
				{ owner_user_id: userId },
				clusterURLs(),
				REQUEST_CONFIG
			)
		)
	}

	function setSelected(ids: string[]) {
		selectedIds.value = ids.filter((id) => memberIds.value.has(id))
	}

	function toggleSelected(userId: string, checked?: boolean) {
		const isSelected = selectedIds.value.includes(userId)
		const next = checked ?? !isSelected
		if (next && !isSelected && memberIds.value.has(userId)) {
			selectedIds.value = [...selectedIds.value, userId]
		} else if (!next && isSelected) {
			selectedIds.value = selectedIds.value.filter((id) => id !== userId)
		}
	}

	function clearSelection() {
		selectedIds.value = []
	}

	return {
		pipelineId,
		clusterUrl,
		access,
		selectedIds,
		error,
		errorUserId,
		hasChanges,
		accessLost,
		loading,
		owner,
		members,
		canInvite,
		canManageInvitations,
		canTransfer,
		memberCount,
		selectedCount,
		memberIds,
		open,
		reset,
		fetchAccess,
		inviteMembers,
		updateMemberRoles,
		removeMembers,
		transferOwnership,
		setSelected,
		toggleSelected,
		clearSelection
	}
})
