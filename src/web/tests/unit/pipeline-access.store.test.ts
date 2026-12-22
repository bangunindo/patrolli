// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import pipelinesApi from '@/app/api/pipelines.api'
import { usePipelineAccessStore } from '@/stores/pipeline-access.store'
import type { IPipelineAccess } from '@@/shared/types/pipeline-access.type'

function accessWith(...members: [string, 'editor' | 'viewer'][]): IPipelineAccess {
	return {
		owner: { user_id: 'owner', username: 'owner' },
		members: members.map(([id, role]) => ({
			user_id: id,
			username: id,
			role,
			last_updated: '2026-12-22T00:00:00Z'
		})),
		can_manage: true
	}
}

const ok = (data: IPipelineAccess) => ({ success: true, status_code: 200, data }) as any

describe('pipeline access store', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.restoreAllMocks()
	})

	it('opens a pipeline and loads its access for that cluster', async () => {
		const spy = vi
			.spyOn(pipelinesApi, 'getPipelineAccess')
			.mockResolvedValue(ok(accessWith(['budi', 'editor'])))
		const store = usePipelineAccessStore()

		expect(await store.open('pipe-1', 'http://alpha')).toBe(true)
		expect(spy).toHaveBeenCalledWith('pipe-1', ['http://alpha'])
		expect(store.owner?.username).toBe('owner')
		expect(store.memberCount).toBe(1)
		expect(store.canManage).toBe(true)
	})

	it('sends bulk invite, update and remove payloads', async () => {
		vi.spyOn(pipelinesApi, 'getPipelineAccess').mockResolvedValue(ok(accessWith()))
		const invite = vi
			.spyOn(pipelinesApi, 'invitePipelineMembers')
			.mockResolvedValue(ok(accessWith(['a', 'viewer'], ['b', 'viewer'])))
		const update = vi
			.spyOn(pipelinesApi, 'updatePipelineMembers')
			.mockResolvedValue(ok(accessWith(['a', 'editor'], ['b', 'editor'])))
		const remove = vi
			.spyOn(pipelinesApi, 'removePipelineMembers')
			.mockResolvedValue(ok(accessWith()))
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		expect(await store.inviteMembers(['a', 'b'], 'viewer')).toBe(true)
		expect(invite).toHaveBeenCalledWith(
			'pipe-1',
			{
				members: [
					{ user_id: 'a', role: 'viewer' },
					{ user_id: 'b', role: 'viewer' }
				]
			},
			undefined
		)
		expect(store.memberCount).toBe(2)

		expect(await store.updateMemberRoles(['a', 'b'], 'editor')).toBe(true)
		expect(update.mock.calls[0]![1]).toEqual({
			members: [
				{ user_id: 'a', role: 'editor' },
				{ user_id: 'b', role: 'editor' }
			]
		})

		expect(await store.removeMembers(['a', 'b'])).toBe(true)
		expect(remove.mock.calls[0]![1]).toEqual({ user_ids: ['a', 'b'] })
		expect(store.memberCount).toBe(0)
	})

	it('drops removed members from the selection', async () => {
		vi.spyOn(pipelinesApi, 'getPipelineAccess').mockResolvedValue(
			ok(accessWith(['a', 'viewer'], ['b', 'viewer']))
		)
		vi.spyOn(pipelinesApi, 'removePipelineMembers').mockResolvedValue(
			ok(accessWith(['b', 'viewer']))
		)
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		store.setSelected(['a', 'b', 'not-a-member'])
		expect(store.selectedIds).toEqual(['a', 'b'])

		await store.removeMembers(['a'])
		expect(store.selectedIds).toEqual(['b'])

		store.toggleSelected('b')
		expect(store.selectedCount).toBe(0)
	})

	it('keeps state and exposes the error detail when a request fails', async () => {
		vi.spyOn(pipelinesApi, 'getPipelineAccess').mockResolvedValue(
			ok(accessWith(['a', 'viewer']))
		)
		vi.spyOn(pipelinesApi, 'invitePipelineMembers').mockRejectedValue({
			status: 409,
			data: { error: { detail: 'User b is already a member' } }
		})
		const store = usePipelineAccessStore()
		await store.open('pipe-1')

		expect(await store.inviteMembers(['b'], 'viewer')).toBe(false)
		expect(store.error).toBe('User b is already a member')
		expect(store.memberCount).toBe(1)
		expect(store.loading.mutate).toBe(false)
	})

	it('ignores a response for a pipeline that was closed', async () => {
		let resolve!: (v: any) => void
		vi.spyOn(pipelinesApi, 'getPipelineAccess').mockReturnValue(
			new Promise((r) => (resolve = r))
		)
		const store = usePipelineAccessStore()
		const pending = store.open('pipe-1')
		store.reset()
		resolve(ok(accessWith(['a', 'viewer'])))

		expect(await pending).toBe(false)
		expect(store.access).toBeNull()
	})
})
