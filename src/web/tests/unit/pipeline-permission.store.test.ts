// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import authApi from '@/app/api/auth.api'
import hostsApi from '@/app/api/hosts.api'
import pipelinesApi from '@/app/api/pipelines.api'
import sinksApi from '@/app/api/sinks.api'
import usersApi from '@/app/api/users.api'
import cookieHelper from '@/app/helpers/cookie.helper'
import { useAuthStore } from '@/stores/auth.store'
import { usePipelineAccessStore } from '@/stores/pipeline-access.store'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import { usePipelinePermissionStore } from '@/stores/pipeline-permission.store'

const ok = (data: unknown) => ({ success: true, status_code: 200, data }) as any

const invitedAs = (role: 'editor' | 'viewer') =>
	ok({ invitations: [{ user_id: 'me', username: 'me', display_name: null, role }] })

describe('pipeline permissions', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.restoreAllMocks()
		useAuthStore().user = { sub: 'me', username: 'me' }
		vi.spyOn(pipelinesApi, 'getPipelineInvitations').mockResolvedValue(invitedAs('viewer'))
		vi.spyOn(usersApi, 'getUserById').mockResolvedValue(ok({ role_name: 'Member' }))
	})

	describe('permission store', () => {
		it('keeps the same pipeline id on two clusters apart', async () => {
			const store = usePipelinePermissionStore()
			await store.load('p', 'http://alpha')

			expect(store.permissionsFor('p', 'http://alpha').canEdit).toBe(false)
			expect(store.isLoaded('p', 'http://beta')).toBe(false)
			expect(store.permissionsFor('p', 'http://beta').canEdit).toBe(true)

			store.clear()
			expect(store.isLoaded('p', 'http://alpha')).toBe(false)
		})

		it('gives full access to a caller who is not invited', async () => {
			const store = usePipelinePermissionStore()
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(
				ok({ invitations: [] })
			)

			expect(await store.load('p')).toBeNull()
			expect(store.permissionsFor('p').canDelete).toBe(true)
		})

		it('waits for the current user after a page reload', async () => {
			useAuthStore().user = null
			vi.spyOn(cookieHelper, 'get').mockReturnValue('true')
			vi.spyOn(authApi, 'me').mockResolvedValue(ok({ user: { sub: 'me', username: 'me' } }))

			expect(await usePipelinePermissionStore().load('p')).toBe('viewer')
		})

		it('gives full access to an invited administrator', async () => {
			vi.mocked(usersApi.getUserById).mockResolvedValue(ok({ role_name: 'Superadmin' }))
			expect(await usePipelinePermissionStore().load('p')).toBeNull()
		})

		it('uses the invitation role when the cluster role cannot be loaded', async () => {
			vi.mocked(usersApi.getUserById).mockRejectedValue({ status: 500 })
			expect(await usePipelinePermissionStore().load('p')).toBe('viewer')
		})

		it('keeps a known role when the current user cannot be loaded', async () => {
			const store = usePipelinePermissionStore()
			await store.load('p')
			useAuthStore().user = null
			vi.spyOn(useAuthStore(), 'ensureCurrentUser').mockResolvedValue(null)

			expect(await store.load('p')).toBe('viewer')
		})

		it('uses the given invitations instead of requesting them', async () => {
			const invitations = invitedAs('editor').data.invitations
			expect(await usePipelinePermissionStore().load('p', null, invitations)).toBe('editor')
			expect(pipelinesApi.getPipelineInvitations).not.toHaveBeenCalled()
		})

		it('shows every action when the first load fails, but keeps a known role', async () => {
			const store = usePipelinePermissionStore()
			vi.mocked(pipelinesApi.getPipelineInvitations).mockRejectedValueOnce({ status: 500 })
			expect(await store.load('p')).toBeNull()
			expect(store.isLoaded('p')).toBe(true)

			expect(await store.load('p')).toBe('viewer')
			vi.mocked(pipelinesApi.getPipelineInvitations).mockRejectedValueOnce({ status: 500 })
			expect(await store.load('p')).toBe('viewer')
		})

		it('uses an older load that is still pending when a newer one fails', async () => {
			const store = usePipelinePermissionStore()
			let finishOld!: (value: any) => void
			vi.mocked(pipelinesApi.getPipelineInvitations)
				.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
				.mockRejectedValueOnce({ status: 502 })
			const old = store.load('p')
			const failed = store.load('p')
			await new Promise((resolve) => setTimeout(resolve))
			expect(store.isLoaded('p')).toBe(false)

			finishOld(invitedAs('viewer'))
			await old
			expect(await failed).toBe('viewer')
			expect(store.permissionsFor('p').canEdit).toBe(false)
		})

		it('ignores an older response that arrives last', async () => {
			const store = usePipelinePermissionStore()
			let finishOld!: (value: any) => void
			vi.mocked(pipelinesApi.getPipelineInvitations).mockReturnValueOnce(
				new Promise((resolve) => (finishOld = resolve))
			)
			const old = store.load('p')
			await store.load('p')
			finishOld(invitedAs('editor'))
			await old

			expect(store.permissionsFor('p').canEdit).toBe(false)
		})
	})

	describe('SSO caller', () => {
		const mockUsers = (...users: { user_id: string; sso_linked?: boolean }[]) =>
			vi
				.spyOn(usersApi, 'getUsers')
				.mockImplementation(async (query) =>
					ok({ users: users.filter((u) => query?.user_ids?.includes(u.user_id) ?? true) })
				)

		const invite = (...ids: string[]) =>
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(
				ok({
					invitations: ids.map((id) => ({
						user_id: id,
						username: id,
						role: id === 'me' ? 'viewer' : 'editor'
					}))
				})
			)

		beforeEach(() => {
			// The local account was renamed, so no name in the token matches it.
			useAuthStore().user = {
				sub: 'idp-1',
				preferred_username: 'old-name',
				email: 'old-name@example.test'
			}
		})

		it('uses the invitation of its own renamed account', async () => {
			mockUsers({ user_id: 'me', sso_linked: true }, { user_id: 'other' })
			const store = usePipelinePermissionStore()

			expect(await store.load('p')).toBe('viewer')
			expect(store.permissionsFor('p').canEdit).toBe(false)
		})

		it('finds its own account among several invitations', async () => {
			invite('other', 'me')
			const getUsers = mockUsers({ user_id: 'other' }, { user_id: 'me', sso_linked: true })

			expect(await usePipelinePermissionStore().load('p')).toBe('viewer')
			expect(getUsers).toHaveBeenCalledTimes(1)
			expect(getUsers.mock.calls[0]?.[0]).toEqual({ user_ids: ['other', 'me'], limit: 2 })
		})

		it('gives full access to an owner, even when an invited name matches', async () => {
			useAuthStore().user = { sub: 'idp-1', preferred_username: 'me' }
			mockUsers({ user_id: 'me' }, { user_id: 'owner', sso_linked: true })
			expect(await usePipelinePermissionStore().load('p')).toBeNull()
		})

		it.each([[['me']], [['me', 'other']]])(
			'gives full access to an administrator when %j are invited',
			async (ids) => {
				invite(...ids)
				mockUsers(
					{ user_id: 'me', sso_linked: true },
					{ user_id: 'other', sso_linked: false }
				)
				expect(await usePipelinePermissionStore().load('p')).toBeNull()
			}
		)

		it('keeps a known role when the accounts cannot be loaded', async () => {
			const getUsers = mockUsers({ user_id: 'me', sso_linked: true }, { user_id: 'other' })
			const store = usePipelinePermissionStore()
			await store.load('p')

			getUsers.mockRejectedValueOnce({ status: 502 })
			expect(await store.load('p')).toBe('viewer')
			getUsers.mockResolvedValueOnce(ok({ users: [] }))
			expect(await store.load('p')).toBe('viewer')
		})
	})

	describe('access store', () => {
		beforeEach(() => {
			vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue(ok({ owner_user_id: null }))
		})

		it.each([
			['viewer', false],
			['editor', true]
		] as const)('limits what a %s can manage', async (role, canInvite) => {
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(invitedAs(role))
			const store = usePipelineAccessStore()
			expect(store.canInvite).toBe(false)
			await store.open('p')

			expect(store.canInvite).toBe(canInvite)
			expect(store.canManageInvitations).toBe(false)
			expect(store.canTransfer).toBe(false)
		})

		it('lets the owner manage everything', async () => {
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(
				ok({ invitations: [] })
			)
			const store = usePipelineAccessStore()
			await store.open('p')

			expect(store.canInvite && store.canManageInvitations && store.canTransfer).toBe(true)
		})
	})

	describe('builder store', () => {
		beforeEach(() => {
			vi.spyOn(pipelinesApi, 'updatePipelineGraph').mockResolvedValue(
				ok({ graph: { nodes: [], relations: [] } })
			)
		})

		async function openBuilder() {
			const store = usePipelineBuildStore()
			store.pipelineId = 'p'
			store.canvasId = 'c'
			await store.refreshPermissions()
			return store
		}

		it('does not let a viewer change or save the canvas', async () => {
			const store = await openBuilder()
			store.markDirty()

			expect(store.isDirty).toBe(false)
			expect(await store.saveGraph()).toBe(false)
			expect(pipelinesApi.updatePipelineGraph).not.toHaveBeenCalled()
		})

		it('ignores an older role that arrives after a newer one', async () => {
			const store = await openBuilder()
			let finishOld!: (value: any) => void
			vi.mocked(pipelinesApi.getPipelineInvitations).mockReturnValueOnce(
				new Promise((resolve) => (finishOld = resolve))
			)
			const old = store.refreshPermissions()
			await store.refreshPermissions()
			finishOld(invitedAs('editor'))
			await old

			expect(store.permissions.canEdit).toBe(false)
		})

		it('follows a role loaded by the access modal', async () => {
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(invitedAs('editor'))
			vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue(ok({ owner_user_id: null }))
			const store = await openBuilder()
			expect(store.permissions.canEdit).toBe(true)

			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(invitedAs('viewer'))
			await usePipelineAccessStore().open('p')
			expect(store.permissions.canEdit).toBe(false)
		})

		it('keeps the role when the cluster is only known from the pipeline detail', async () => {
			vi.spyOn(hostsApi, 'getHosts').mockResolvedValue(ok({ hosts: [], total: 0 }))
			vi.spyOn(sinksApi, 'getSinks').mockResolvedValue(ok({ sinks: [], total: 0 }))
			vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue(
				ok({ host_ids: [], sink_ids: [], cluster_url: 'http://alpha' })
			)
			const store = usePipelineBuildStore()
			await store.loadBuilder('p', 'default')

			expect(store.clusterUrl).toBe('http://alpha')
			expect(store.permissions.canEdit).toBe(false)
		})

		it('lets an editor save, but not manage hosts and sinks', async () => {
			vi.mocked(pipelinesApi.getPipelineInvitations).mockResolvedValue(invitedAs('editor'))
			const store = await openBuilder()
			store.markDirty()

			expect(store.isDirty).toBe(true)
			expect(await store.saveGraph()).toBe(true)
			expect(store.permissions.canManageHostsSinks).toBe(false)
		})
	})
})
