// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import UserTable from '@/components/users/UserTable.vue'
import { useUsersStore } from '@/stores/users.store'
import usersApi from '@/app/api/users.api'
import type { IUserRecord } from '@@/shared/types/user.type'

const mockConfirm = vi.fn()
const mockSetConfirmLoadingText = vi.fn()

vi.mock('@/composables/useConfirm', () => ({
	useConfirm: () => ({
		confirm: mockConfirm,
		setConfirmLoadingText: mockSetConfirmLoadingText
	})
}))

vi.mock('vue-router', () => ({
	useRoute: () => ({ query: {} })
}))

describe('UserTable & Store Bulk Selection', () => {
	const mountedWrappers: VueWrapper[] = []

	afterEach(() => {
		while (mountedWrappers.length > 0) {
			mountedWrappers.pop()?.unmount()
		}
		vi.restoreAllMocks()
		mockConfirm.mockReset()
		mockSetConfirmLoadingText.mockReset()
	})

	const dummyUsers: IUserRecord[] = [
		{
			user_id: 'u-1',
			username: 'alice',
			display_name: 'Alice',
			email: 'alice@example.com',
			adm_status: 1,
			allow_sso: true,
			sso_linked: false,
			role_id: 'role-1',
			role_name: 'Member',
			last_updated: '2026-10-08T00:00:00Z',
			cluster_url: 'http://test-cluster'
		},
		{
			user_id: 'u-2',
			username: 'bob',
			display_name: 'Bob',
			email: 'bob@example.com',
			adm_status: 0,
			allow_sso: false,
			sso_linked: false,
			role_id: 'role-1',
			role_name: 'Member',
			last_updated: '2026-10-07T00:00:00Z',
			cluster_url: 'http://test-cluster'
		}
	]

	const commonStubs = {
		AppTable: {
			props: ['columns', 'data', 'selected'],
			emits: ['update:selected'],
			template: '<div class="mock-app-table" />'
		},
		UiIcon: true,
		UiButton: {
			props: ['disabled'],
			template:
				'<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot/></button>'
		},
		UiDropdownMenu: { template: '<div><slot/></div>' },
		UiDropdownMenuTrigger: { template: '<div><slot/></div>' },
		UiDropdownMenuContent: { template: '<div><slot/></div>' },
		UiDropdownMenuItem: { template: '<div><slot/></div>' },
		UiDialog: {
			props: ['open'],
			template: '<div v-if="open" class="mock-modal"><slot/></div>'
		},
		UiDialogContent: { template: '<div><slot/></div>' },
		UiDialogHeader: { template: '<div><slot/></div>' },
		UiDialogTitle: { template: '<div><slot/></div>' },
		UiDialogDescription: { template: '<div><slot/></div>' },
		UiDialogFooter: { template: '<div><slot/></div>' }
	}

	it('bulkUpdateUserStatus and bulkDeleteUsers update store state via BFF endpoints', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useUsersStore()
		store.users = JSON.parse(JSON.stringify(dummyUsers))

		const updateSpy = vi.spyOn(usersApi, 'bulkUpdateUsers').mockResolvedValue({
			success: true,
			data: {
				succeeded: [{ user_id: 'u-2', cluster_url: 'http://test-cluster' }],
				failed: []
			}
		} as any)

		const updateRes = await store.bulkUpdateUserStatus([dummyUsers[1]!], 1)
		expect(updateSpy).toHaveBeenCalledWith(
			{
				items: [{ user_id: 'u-2', adm_status: 1, cluster_url: 'http://test-cluster' }]
			},
			expect.objectContaining({
				suppressSuccessToast: true,
				suppressErrorToast: true,
				rethrowErrors: true
			})
		)
		expect(updateRes.succeeded).toHaveLength(1)
		expect(store.users[1]?.adm_status).toBe(1)

		vi.spyOn(usersApi, 'bulkDeleteUsers').mockResolvedValue({
			success: true,
			data: {
				succeeded: [{ user_id: 'u-1', cluster_url: 'http://test-cluster' }],
				failed: [
					{
						user_id: 'u-2',
						cluster_url: 'http://test-cluster',
						error: 'Cannot delete user'
					}
				]
			}
		} as any)

		const deleteRes = await store.bulkDeleteUsers([dummyUsers[0]!, dummyUsers[1]!])
		expect(deleteRes.succeeded).toHaveLength(1)
		expect(deleteRes.failed).toHaveLength(1)
		expect(store.users.map((u) => u.user_id)).toEqual(['u-2'])
	})

	it('fetchAllMatchingUsers paginates through all matching users', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useUsersStore()

		const getUsersSpy = vi.spyOn(usersApi, 'getUsers').mockResolvedValue({
			success: true,
			data: {
				users: dummyUsers,
				total: 2
			}
		} as any)

		const result = await store.fetchAllMatchingUsers(['http://test-cluster'], 200)
		expect(getUsersSpy).toHaveBeenCalledTimes(1)
		expect(result).toHaveLength(2)
		expect(result[0]?.user_id).toBe('u-1')
	})

	it('displays BulkActionBar, supports Select all / Unselect all, and narrows selection on partial failure', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useUsersStore()
		vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined as any)
		store.users = JSON.parse(JSON.stringify(dummyUsers))
		store.pagination.totalRecords = 8

		vi.spyOn(store, 'bulkUpdateUserStatus').mockResolvedValue({
			succeeded: [dummyUsers[0]!],
			failed: [{ item: dummyUsers[1]!, error: 'Cannot deactivate self' }]
		})

		const wrapper = mount(UserTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').exists()).toBe(false)

		const appTable = wrapper.findComponent(commonStubs.AppTable)
		appTable.vm.$emit('update:selected', [dummyUsers[0], dummyUsers[1]])
		await flushPromises()

		const bar = wrapper.find('[data-testid="user-bulk-action-bar"]')
		expect(bar.exists()).toBe(true)
		expect(bar.text()).toContain('2 users selected · this page')
		expect(bar.text()).toContain('Select all (8)')

		const selectAllBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Select all (8)'))
		await selectAllBtn?.trigger('click')
		await flushPromises()
		expect(bar.text()).toContain('8 users selected · all pages')

		const unselectAllBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Unselect all'))
		await unselectAllBtn?.trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').exists()).toBe(false)

		appTable.vm.$emit('update:selected', [dummyUsers[0], dummyUsers[1]])
		await flushPromises()

		const updateStatusBtn = wrapper
			.find('[data-testid="user-bulk-action-bar"]')
			.findAll('button')
			.find((btn) => btn.text().includes('Update status'))
		await updateStatusBtn?.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('Update User Status')
		expect(wrapper.text()).toContain('Active')
		expect(wrapper.text()).toContain('Inactive')

		const inactiveRadio = wrapper.find('input[type="radio"][value="0"]')
		await inactiveRadio.setValue(true)

		const confirmStatusBtn = wrapper
			.findAll('.mock-modal button')
			.find((btn) => btn.text().includes('Update Status'))
		await confirmStatusBtn?.trigger('click')
		await flushPromises()

		expect(store.bulkUpdateUserStatus).toHaveBeenCalledWith(
			[dummyUsers[0], dummyUsers[1]],
			0,
			expect.any(Function)
		)
		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').text()).toContain(
			'1 user selected · this page'
		)
	})

	it('preserves selection when deleteUser fails and cleans excludedKeys when deleteUser succeeds without clusterURLs', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useUsersStore()
		vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined as any)
		store.users = JSON.parse(JSON.stringify(dummyUsers))
		store.pagination.totalRecords = 8

		const wrapper = mount(UserTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		const appTable = wrapper.findComponent(commonStubs.AppTable)
		appTable.vm.$emit('update:selected', [dummyUsers[0], dummyUsers[1]])
		await flushPromises()

		const bar = wrapper.find('[data-testid="user-bulk-action-bar"]')
		const selectAllBtn = bar
			.findAll('button')
			.find((btn) => btn.text().includes('Select all (8)'))
		await selectAllBtn?.trigger('click')
		await flushPromises()

		// Deselect user 1 so it lands in excludedKeys while selectAllPages is active
		appTable.vm.$emit('update:selected', [dummyUsers[1]])
		await flushPromises()
		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').text()).toContain(
			'7 users selected · all pages'
		)

		// Failed deleteUser (returns undefined) must keep selection & excluded count intact
		const deleteSpy = vi.spyOn(usersApi, 'deleteUser').mockResolvedValueOnce(undefined as any)
		await store.deleteUser('u-1')
		await flushPromises()
		expect(deleteSpy).toHaveBeenCalledTimes(1)
		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').text()).toContain(
			'7 users selected · all pages'
		)

		// Successful deleteUser without clusterURLs must remove u-1 from excludedKeys (count goes from 7 -> 8, matching totalRecords)
		deleteSpy.mockResolvedValueOnce({ success: true, data: {} } as any)
		await store.deleteUser('u-1')
		await flushPromises()
		expect(wrapper.find('[data-testid="user-bulk-action-bar"]').text()).toContain(
			'8 users selected · all pages'
		)
	})

	it('emits sync-page when refetchUsersAndClampPage clamps to page 1 with total === 0', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useUsersStore()
		store.users = JSON.parse(JSON.stringify(dummyUsers))
		store.pagination.currentPage = 2
		store.pagination.rows = 10
		store.pagination.totalRecords = 12
		store.filter.offset = 10

		vi.spyOn(store, 'fetchUsers').mockImplementation(async () => {
			store.users = []
			store.pagination.totalRecords = 0
			return { success: true, data: { users: [], total: 0 } } as any
		})
		vi.spyOn(store, 'bulkDeleteUsers').mockResolvedValue({
			succeeded: [dummyUsers[0]!],
			failed: []
		})
		mockConfirm.mockImplementationOnce(async (opts: any) => {
			await opts.onConfirm?.()
			return 'confirm'
		})

		const wrapper = mount(UserTable, {
			global: {
				plugins: [pinia],
				stubs: commonStubs
			}
		})
		mountedWrappers.push(wrapper)
		await flushPromises()

		const appTable = wrapper.findComponent(commonStubs.AppTable)
		appTable.vm.$emit('update:selected', [dummyUsers[0]])
		await flushPromises()

		const deleteBtn = wrapper
			.find('[data-testid="user-bulk-action-bar"]')
			.findAll('button')
			.find((btn) => btn.text().includes('Delete'))
		await deleteBtn?.trigger('click')
		await flushPromises()

		expect(store.pagination.currentPage).toBe(1)
		expect(store.filter.offset).toBe(0)
		expect(wrapper.emitted('sync-page')?.[0]).toEqual([{ limit: 10, offset: 0, page: 1 }])
	})
})
