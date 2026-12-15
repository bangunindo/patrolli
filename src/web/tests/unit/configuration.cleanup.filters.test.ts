// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia } from 'pinia'
import '@/prototypes/string.prototype'
import {
	resetConfigurationFilterTestContext,
	mockRoute,
	globalStubs,
	mockReplace
} from './helpers/configuration-filters.setup'

vi.stubGlobal('definePageMeta', vi.fn())

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute,
	useRouter: () => ({
		push: vi.fn(),
		replace: mockReplace
	})
}))

vi.mock('@/app/services/http.service', async () => {
	const { createHttpServiceMock } = await import('./helpers/configuration-filters.setup')
	return createHttpServiceMock()
})

vi.mock('@/app/api/hosts.api', async () => {
	const { createHostsApiMock } = await import('./helpers/configuration-filters.setup')
	return createHostsApiMock()
})

import { usePipelineStore } from '@/stores/pipelines.store'
import { useTemplatesStore } from '@/stores/templates.store'
import { useUsersStore } from '@/stores/users.store'
import AppTable from '@/components/app/AppTable.vue'
import TemplateTable from '@/components/configuration/templates/Table.vue'
import PipelineTable from '@/components/pipeline/Table.vue'
import UserToolbar from '@/components/users/UserToolbar.vue'
import PipelineIndex from '@/pages/pipeline/index.vue'
import TemplateIndex from '@/pages/configuration/template/index.vue'
import UserManagementIndex from '@/pages/user-management/index.vue'

describe('Configuration Cleanup Filters', () => {
	let pinia: ReturnType<typeof createPinia>

	enableAutoUnmount(afterEach)

	beforeEach(() => {
		pinia = resetConfigurationFilterTestContext()
	})

	describe('Templates Cleanup', () => {
		it('should show Reset button in TemplateTable when search is active and reset Name in one fetch', async () => {
			const store = useTemplatesStore()
			const fetchTemplatesSpy = vi.spyOn(store, 'fetchTemplates')
			const wrapper = mount(TemplateTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.name = 'linux'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchTemplatesSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchTemplatesSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset templatesStore filter and currentTemplate on unmount without extra fetch', async () => {
			const store = useTemplatesStore()
			const fetchTemplatesSpy = vi.spyOn(store, 'fetchTemplates')
			const wrapper = mount(TemplateIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			store.filter.name = 'linux'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentTemplate = { template_id: 'tmpl-1', name: 'Linux' } as any
			const initialLimit = store.filter.limit

			fetchTemplatesSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentTemplate).toBeNull()
			expect(fetchTemplatesSpy).not.toHaveBeenCalled()
		})
	})

	describe('Pipeline Cleanup', () => {
		it('should show Reset button in PipelineTable when search is active and reset Name in one fetch', async () => {
			const store = usePipelineStore()
			const fetchPipelinesSpy = vi.spyOn(store, 'fetchPipelines')
			const wrapper = mount(PipelineTable, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			const findResetButton = () =>
				wrapper.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.name = 'telemetry'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchPipelinesSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.name).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchPipelinesSpy).toHaveBeenCalledTimes(1)
		})

		it('should reset pipelineStore filter and currentPipeline on unmount without extra fetch', async () => {
			const store = usePipelineStore()
			const fetchPipelinesSpy = vi.spyOn(store, 'fetchPipelines')
			const wrapper = mount(PipelineIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			store.filter.name = 'telemetry'
			store.filter.order_by = 'name'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentPipeline = { id: 'pipe-1', name: 'Telemetry' } as any
			const initialLimit = store.filter.limit

			fetchPipelinesSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.name).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentPipeline).toBeNull()
			expect(fetchPipelinesSpy).not.toHaveBeenCalled()
		})
	})

	describe('User Management Cleanup', () => {
		it('should show Reset button in UserToolbar and perform single fetch on reset, pagination, and sort', async () => {
			const store = useUsersStore()
			const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
			const { UserToolbar: _t, UserTable: _tb, ...stubsWithoutUsers } = globalStubs
			const wrapper = mount(UserManagementIndex, {
				global: { plugins: [pinia], stubs: stubsWithoutUsers }
			})
			await flushPromises()

			const toolbar = wrapper.findComponent(UserToolbar)
			const findResetButton = () =>
				toolbar.findAll('button').find((btn) => btn.text().trim() === 'Reset')

			expect(findResetButton()).toBeUndefined()

			store.filter.username = 'admin'
			store.pagination.currentPage = 2
			store.filter.offset = 10
			await flushPromises()

			expect(findResetButton()).toBeDefined()

			fetchUsersSpy.mockClear()
			await findResetButton()!.trigger('click')
			await flushPromises()

			expect(findResetButton()).toBeUndefined()
			expect(store.filter.username).toBeUndefined()
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.offset).toBe(0)
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			fetchUsersSpy.mockClear()
			const appTable = wrapper.findComponent(AppTable)
			appTable.vm.$emit('update:page', { limit: 25, offset: 25, page: 2 })
			await flushPromises()
			expect(store.pagination.currentPage).toBe(2)
			expect(store.pagination.rows).toBe(25)
			expect(mockRoute.query).toEqual({ page: '2', limit: '25' })
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			fetchUsersSpy.mockClear()
			appTable.vm.$emit('update:sort', { key: 'user', order: 'desc' })
			await flushPromises()
			expect(store.filter.order_by).toBe('username')
			expect(store.filter.order_dir).toBe('desc')
			expect(mockRoute.query).toEqual({
				page: '2',
				limit: '25',
				order_by: 'username',
				order_dir: 'desc'
			})
			expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

			wrapper.unmount()
		})

		it('should preserve page and not trigger delayed search refetch on external Back/Forward route change', async () => {
			vi.useFakeTimers()
			try {
				const store = useUsersStore()
				const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
				mockRoute.query = { username: 'alice', page: '2' }
				const { UserToolbar: _t, UserTable: _tb, ...stubsWithoutUsers } = globalStubs
				const wrapper = mount(UserManagementIndex, {
					global: { plugins: [pinia], stubs: stubsWithoutUsers }
				})
				await flushPromises()

				fetchUsersSpy.mockClear()
				mockRoute.query = { username: 'bob', page: '3' }
				await nextTick()
				await flushPromises()

				expect(store.filter.username).toBe('bob')
				expect(store.pagination.currentPage).toBe(3)
				expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

				vi.advanceTimersByTime(600)
				await flushPromises()

				expect(store.pagination.currentPage).toBe(3)
				expect(mockRoute.query).toEqual({ username: 'bob', page: '3' })
				expect(fetchUsersSpy).toHaveBeenCalledTimes(1)

				wrapper.unmount()
			} finally {
				vi.useRealTimers()
			}
		})

		it('should reset usersStore filter and currentUser on unmount without extra fetch', async () => {
			const store = useUsersStore()
			const fetchUsersSpy = vi.spyOn(store, 'fetchUsers').mockResolvedValue(undefined)
			const wrapper = mount(UserManagementIndex, {
				global: { plugins: [pinia], stubs: globalStubs }
			})
			await flushPromises()

			store.filter.username = 'admin'
			store.filter.order_by = 'username'
			store.filter.order_dir = 'asc'
			store.filter.offset = 20
			store.pagination.currentPage = 3
			store.currentUser = { user_id: 'user-1', username: 'admin' } as any
			const initialLimit = store.filter.limit

			fetchUsersSpy.mockClear()
			wrapper.unmount()
			await flushPromises()

			expect(store.filter.username).toBeUndefined()
			expect(store.filter.order_by).toBeUndefined()
			expect(store.filter.order_dir).toBeUndefined()
			expect(store.filter.offset).toBe(0)
			expect(store.pagination.currentPage).toBe(1)
			expect(store.filter.limit).toBe(initialLimit)
			expect(store.currentUser).toBeNull()
			expect(fetchUsersSpy).not.toHaveBeenCalled()
		})
	})
})
