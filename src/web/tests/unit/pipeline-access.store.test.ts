// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import pipelinesApi from '@/app/api/pipelines.api'
import usersApi from '@/app/api/users.api'
import { useAuthStore } from '@/stores/auth.store'
import { usePipelineAccessStore } from '@/stores/pipeline-access.store'

type Member = [string, 'editor' | 'viewer']

const ok = (data: unknown) => ({ success: true, status_code: 200, data }) as any

const invitations = (...members: Member[]) =>
	ok({
		invitations: members.map(([id, role]) => ({
			user_id: id,
			username: id,
			display_name: null,
			role
		}))
	})

function mockInvitations(...members: Member[]) {
	return vi
		.spyOn(pipelinesApi, 'getPipelineInvitations')
		.mockResolvedValue(invitations(...members))
}

describe('pipeline access store', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.restoreAllMocks()
		useAuthStore().user = { sub: 'owner', username: 'owner' }
		vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue(ok({ owner_user_id: 'owner' }))
		vi.spyOn(usersApi, 'getUserById').mockResolvedValue(
			ok({ user_id: 'owner', username: 'owner-name' })
		)
	})

	it('loads the owner and invitations from the given cluster', async () => {
		const list = mockInvitations(['budi', 'editor'])
		const store = usePipelineAccessStore()

		expect(await store.open('pipe-1', 'http://alpha')).toBe(true)
		expect(list).toHaveBeenCalledWith('pipe-1', ['http://alpha'], expect.anything())
		expect(usersApi.getUserById).toHaveBeenCalledWith(
			'owner',
			['http://alpha'],
			expect.anything()
		)
		expect(store.owner?.username).toBe('owner-name')
		expect(store.memberCount).toBe(1)
	})

	it('supports a pipeline without an owner', async () => {
		vi.mocked(pipelinesApi.getPipelineById).mockResolvedValue(ok({ owner_user_id: null }))
		mockInvitations(['a', 'viewer'])
		const store = usePipelineAccessStore()

		expect(await store.open('pipe-1')).toBe(true)
		expect(store.owner).toBeNull()
		expect(usersApi.getUserById).not.toHaveBeenCalled()
	})

	it('still lists members when the owner lookup fails', async () => {
		vi.mocked(usersApi.getUserById).mockRejectedValue({ status: 403 })
		mockInvitations(['a', 'viewer'])
		const store = usePipelineAccessStore()

		expect(await store.open('pipe-1')).toBe(true)
		expect(store.owner?.user_id).toBe('owner')
		expect(store.memberCount).toBe(1)
	})

	it('sends add, update and remove batches and reloads after each', async () => {
		const list = mockInvitations()
		// Core answers 204, so there is no body to read.
		const patch = vi.spyOn(pipelinesApi, 'patchPipelineInvitations').mockResolvedValue()
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		list.mockResolvedValue(invitations(['a', 'viewer'], ['b', 'viewer']))
		expect(await store.inviteMembers(['a', 'b'], 'viewer')).toBe(true)
		expect(patch.mock.calls[0]![1]).toEqual({
			add: [
				{ user_id: 'a', role: 'viewer' },
				{ user_id: 'b', role: 'viewer' }
			]
		})
		expect(store.memberCount).toBe(2)
		expect(store.hasChanges).toBe(true)

		expect(await store.updateMemberRoles(['a'], 'editor')).toBe(true)
		expect(patch.mock.calls[1]![1]).toEqual({ update: [{ user_id: 'a', role: 'editor' }] })

		store.setSelected(['a', 'b', 'not-a-member'])
		list.mockResolvedValue(invitations(['b', 'viewer']))
		expect(await store.removeMembers(['a'])).toBe(true)
		expect(patch.mock.calls[2]![1]).toEqual({ remove: ['a'] })
		expect(store.selectedIds).toEqual(['b'])
	})

	it('reloads and names the user when core reports a conflict', async () => {
		const list = mockInvitations()
		vi.spyOn(pipelinesApi, 'patchPipelineInvitations').mockRejectedValue({
			status: 409,
			data: {
				error: {
					title: 'Invitation already exists',
					data: { operation: 'add', user_id: 'b' }
				}
			}
		})
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		list.mockResolvedValue(invitations(['b', 'viewer']))
		expect(await store.inviteMembers(['a', 'b'], 'viewer')).toBe(false)
		expect(store.error).toBe('Invitation already exists')
		expect(store.errorUserId).toBe('b')
		expect(store.memberCount).toBe(1)
		expect(store.hasChanges).toBe(false)
		expect(store.loading.mutate).toBe(false)
	})

	it('keeps the list when a change is forbidden', async () => {
		const list = mockInvitations(['a', 'viewer'])
		vi.spyOn(pipelinesApi, 'patchPipelineInvitations').mockRejectedValue({
			status: 403,
			data: { error: { title: 'Forbidden', detail: 'Not permitted' } }
		})
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		expect(await store.removeMembers(['a'])).toBe(false)
		expect(store.error).toBe('Not permitted')
		expect(store.memberCount).toBe(1)
		expect(list).toHaveBeenCalledTimes(1)
	})

	it('transfers ownership and loads the new owner', async () => {
		mockInvitations(['budi', 'editor'])
		const transfer = vi.spyOn(pipelinesApi, 'transferPipelineOwnership').mockResolvedValue()
		const store = usePipelineAccessStore()
		await store.open('pipe-1', 'http://alpha')

		vi.mocked(pipelinesApi.getPipelineById).mockResolvedValue(ok({ owner_user_id: 'budi' }))
		vi.mocked(usersApi.getUserById).mockResolvedValue(ok({ user_id: 'budi', username: 'budi' }))
		expect(await store.transferOwnership('budi')).toBe(true)
		expect(transfer).toHaveBeenCalledWith(
			'pipe-1',
			{ owner_user_id: 'budi' },
			['http://alpha'],
			expect.anything()
		)
		expect(store.owner?.username).toBe('budi')
		expect(store.hasChanges).toBe(true)
		expect(store.accessLost).toBe(false)
	})

	it('reports lost access when the previous owner can no longer see the pipeline', async () => {
		mockInvitations()
		vi.spyOn(pipelinesApi, 'transferPipelineOwnership').mockResolvedValue()
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		vi.mocked(pipelinesApi.getPipelineById).mockRejectedValue({ status: 404 })
		expect(await store.transferOwnership('budi')).toBe(true)
		expect(store.accessLost).toBe(true)
		expect(store.access).toBeNull()
	})

	it('remembers lost access when a retry fails for another reason', async () => {
		mockInvitations()
		const detail = vi.mocked(pipelinesApi.getPipelineById)
		detail.mockRejectedValueOnce({ status: 404 })
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		detail.mockRejectedValueOnce({ status: 502 })
		const retry = store.fetchAccess()
		expect(store.accessLost).toBe(true)
		await retry
		expect(store.accessLost).toBe(true)

		await store.fetchAccess()
		expect(store.accessLost).toBe(false)
	})

	it('looks the owner up again after a failed lookup, but not after a successful one', async () => {
		mockInvitations()
		const getUser = vi.mocked(usersApi.getUserById)
		getUser.mockRejectedValueOnce({ status: 504 })
		const store = usePipelineAccessStore()
		await store.open('pipe-1')
		expect(store.owner?.username).toBe('owner')

		await store.fetchAccess()
		await store.fetchAccess()
		expect(store.owner?.username).toBe('owner-name')
		expect(getUser).toHaveBeenCalledTimes(2)
	})

	it('keeps access when the new owner does not exist or the transfer is forbidden', async () => {
		mockInvitations()
		const transfer = vi.spyOn(pipelinesApi, 'transferPipelineOwnership')
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		for (const status of [404, 403]) {
			transfer.mockRejectedValue({ status, data: { error: { title: 'Rejected' } } })
			expect(await store.transferOwnership('ghost')).toBe(false)
			expect(store.error).toBe('Rejected')
			expect(store.accessLost).toBe(false)
			expect(store.owner?.user_id).toBe('owner')
		}
		expect(store.hasChanges).toBe(false)
	})

	it('reports a saved change as successful when closed during the request or reload', async () => {
		const list = mockInvitations(['a', 'viewer'])
		const patch = vi.spyOn(pipelinesApi, 'patchPipelineInvitations').mockResolvedValue()
		const store = usePipelineAccessStore()

		await store.open('pipe-1')
		let finishPatch!: () => void
		patch.mockReturnValueOnce(new Promise<void>((r) => (finishPatch = r)))
		const duringPatch = store.updateMemberRoles(['a'], 'editor')
		store.reset()
		finishPatch()
		expect(await duringPatch).toBe(true)
		expect(store.hasChanges).toBe(false)

		await store.open('pipe-1')
		let finishReload!: (v: any) => void
		list.mockReturnValueOnce(new Promise((r) => (finishReload = r)))
		const duringReload = store.updateMemberRoles(['a'], 'editor')
		await vi.waitFor(() => expect(store.hasChanges).toBe(true))
		store.reset()
		finishReload(invitations(['a', 'editor']))
		expect(await duringReload).toBe(true)
		expect(store.access).toBeNull()
	})

	it('ignores a response for a pipeline that was closed', async () => {
		let resolve!: (v: any) => void
		vi.spyOn(pipelinesApi, 'getPipelineInvitations').mockReturnValue(
			new Promise((r) => (resolve = r))
		)
		const store = usePipelineAccessStore()
		const pending = store.open('pipe-1')
		store.reset()
		resolve(invitations(['a', 'viewer']))

		expect(await pending).toBe(false)
		expect(store.access).toBeNull()
	})
})
