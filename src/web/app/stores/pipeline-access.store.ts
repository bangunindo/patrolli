// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import pipelinesApi from '@/app/api/pipelines.api'
import type {
	IPipelineAccess,
	IPipelineAccessResponse,
	PipelineMemberRole
} from '@@/shared/types/pipeline-access.type'

function extractErrorMessage(err: any, fallback: string): string {
	return err?.data?.error?.detail || err?.data?.error?.title || err?.message || fallback
}

export const usePipelineAccessStore = defineStore('pipelineAccess', () => {
	const pipelineId = ref<string | null>(null)
	const clusterUrl = ref<string | undefined>(undefined)
	const access = ref<IPipelineAccess | null>(null)
	const selectedIds = ref<string[]>([])
	const error = ref<string | null>(null)
	/** True once a write succeeded since the pipeline was opened. */
	const hasChanges = ref(false)
	const loading = reactive({ fetch: false, mutate: false })

	// Ignores responses for a pipeline that is no longer open.
	let requestToken = 0

	const owner = computed(() => access.value?.owner ?? null)
	const members = computed(() => access.value?.members ?? [])
	const canManage = computed(() => access.value?.can_manage ?? false)
	const memberCount = computed(() => members.value.length)
	const selectedCount = computed(() => selectedIds.value.length)
	const memberIds = computed(() => new Set(members.value.map((m) => m.user_id)))

	function clusterURLs() {
		return clusterUrl.value ? [clusterUrl.value] : undefined
	}

	function reset() {
		requestToken++
		pipelineId.value = null
		clusterUrl.value = undefined
		access.value = null
		selectedIds.value = []
		error.value = null
		hasChanges.value = false
		loading.fetch = false
		loading.mutate = false
	}

	function applyAccess(data: IPipelineAccess) {
		access.value = data
		const ids = new Set(data.members.map((m) => m.user_id))
		selectedIds.value = selectedIds.value.filter((id) => ids.has(id))
	}

	async function fetchAccess(): Promise<boolean> {
		if (!pipelineId.value) return false
		const token = requestToken
		loading.fetch = true
		error.value = null
		try {
			const res = await pipelinesApi.getPipelineAccess(pipelineId.value, clusterURLs())
			if (token !== requestToken) return false
			if (res?.success && res.data) {
				applyAccess(res.data)
				return true
			}
			error.value = extractErrorMessage({ data: res }, 'Failed to load pipeline access')
			return false
		} catch (err) {
			if (token === requestToken) {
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
		count: number,
		fallback: string,
		request: (id: string) => Promise<IPipelineAccessResponse | undefined>
	): Promise<boolean> {
		if (!pipelineId.value || count === 0) return false
		const token = requestToken
		loading.mutate = true
		error.value = null
		try {
			const res = await request(pipelineId.value)
			if (token !== requestToken) return false
			if (res?.success && res.data) {
				applyAccess(res.data)
				hasChanges.value = true
				return true
			}
			error.value = extractErrorMessage({ data: res }, fallback)
			return false
		} catch (err) {
			if (token === requestToken) error.value = extractErrorMessage(err, fallback)
			return false
		} finally {
			if (token === requestToken) loading.mutate = false
		}
	}

	function inviteMembers(userIds: string[], role: PipelineMemberRole) {
		return mutate(userIds.length, 'Failed to invite users', (id) =>
			pipelinesApi.invitePipelineMembers(
				id,
				{ members: userIds.map((user_id) => ({ user_id, role })) },
				clusterURLs()
			)
		)
	}

	function updateMemberRoles(userIds: string[], role: PipelineMemberRole) {
		return mutate(userIds.length, 'Failed to update roles', (id) =>
			pipelinesApi.updatePipelineMembers(
				id,
				{ members: userIds.map((user_id) => ({ user_id, role })) },
				clusterURLs()
			)
		)
	}

	function removeMembers(userIds: string[]) {
		return mutate(userIds.length, 'Failed to remove users', (id) =>
			pipelinesApi.removePipelineMembers(id, { user_ids: userIds }, clusterURLs())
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
		hasChanges,
		loading,
		owner,
		members,
		canManage,
		memberCount,
		selectedCount,
		memberIds,
		open,
		reset,
		fetchAccess,
		inviteMembers,
		updateMemberRoles,
		removeMembers,
		setSelected,
		toggleSelected,
		clearSelection
	}
})
