// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import ModalConfirmation from '@/components/modal/ModalConfirmation.vue'
import RoleAssignedUsersTab from '@/components/roles/RoleAssignedUsersTab.vue'
import { MOCK_ASSIGNABLE_USERS, MOCK_ASSIGNED_USERS } from '@/components/roles/role-management.mock'
import { resetConfirmState } from '@/composables/useConfirm'
import RoleManagementPage from '@/pages/user-management/roles/index.vue'

vi.stubGlobal('definePageMeta', vi.fn())

const uiStubs = {
	UiIcon: { template: '<span />' },
	UiButton: {
		props: ['disabled', 'variant', 'size'],
		emits: ['click'],
		template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
	},
	UiInput: {
		props: ['modelValue', 'placeholder'],
		emits: ['update:modelValue'],
		template:
			'<input :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
	},
	UiBadge: { template: '<span><slot /></span>' },
	UiSeparator: { template: '<hr />' },
	UiAvatar: { template: '<div><slot /></div>' },
	UiAvatarFallback: { template: '<span><slot /></span>' },
	UiSwitch: {
		props: ['checked', 'disabled'],
		emits: ['update:checked'],
		template:
			'<input type="checkbox" :checked="checked" :disabled="disabled" @change="$emit(\'update:checked\', $event.target.checked)" />'
	},
	UiTabs: {
		props: ['modelValue'],
		emits: ['update:modelValue'],
		template: '<div><slot /></div>'
	},
	UiTabsList: { template: '<div><slot /></div>' },
	UiTabsTrigger: {
		props: ['value'],
		template: '<button type="button" :data-tab="value"><slot /></button>'
	},
	UiTabsContent: {
		props: ['value'],
		template: '<div :data-tab-content="value"><slot /></div>'
	},
	UiDropdownMenu: { template: '<div><slot /></div>' },
	UiDropdownMenuTrigger: { template: '<div><slot /></div>' },
	UiDropdownMenuContent: { template: '<div><slot /></div>' },
	UiDropdownMenuItem: {
		emits: ['click'],
		template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>'
	},
	UiPopover: {
		props: ['open'],
		emits: ['update:open'],
		template: '<div><slot /></div>'
	},
	UiPopoverTrigger: { template: '<div><slot /></div>' },
	UiPopoverContent: { template: '<div><slot /></div>' },
	UiPagination: { template: '<div><slot /></div>' },
	UiPaginationList: { template: '<div><slot :items="[]" /></div>' },
	UiPaginationListItem: { template: '<div><slot /></div>' },
	UiPaginationPrev: { template: '<button type="button">Prev</button>' },
	UiPaginationNext: { template: '<button type="button">Next</button>' },
	UiDialog: {
		props: ['open'],
		emits: ['update:open'],
		template: '<div v-if="open" data-test="dialog"><slot /></div>'
	},
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<h2><slot /></h2>' },
	UiDialogDescription: { template: '<p><slot /></p>' },
	UiDialogFooter: { template: '<div><slot /></div>' }
}

const RolePageWithConfirmHost = defineComponent({
	components: { RoleManagementPage, ModalConfirmation },
	template: '<div><RoleManagementPage /><ModalConfirmation /></div>'
})

const mountRolePage = () =>
	mount(RolePageWithConfirmHost, {
		global: { stubs: uiStubs }
	})

describe('Role Management Page', () => {
	beforeEach(() => {
		resetConfirmState()
	})

	it('renders Role manager panel and Admin detail in read-only mode with consistent user count', () => {
		const wrapper = mountRolePage()

		expect(wrapper.text()).toContain('Role manager')
		expect(wrapper.find('h1').text()).toBe('Admin')
		expect(wrapper.text()).toContain('12 users')
		expect(wrapper.text()).toContain('Read-only mode · Select Edit to change access.')
		expect(wrapper.text()).toContain('Pipeline Builder')
		expect(wrapper.text()).toContain('Pipeline scheduling')
		expect(wrapper.text()).toContain('Pipeline menu')
	})

	it('enters edit mode, disables Delete/Clone, toggles permissions, and handles Save / Unsaved modals', async () => {
		const wrapper = mountRolePage()

		const activeMatrix = wrapper.find('[data-tab-content="pipeline_management"]')
		const editButton = activeMatrix.findAll('button').find((b) => b.text().trim() === 'Edit')
		expect(editButton).toBeTruthy()
		await editButton!.trigger('click')

		const deleteBtn = activeMatrix.findAll('button').find((b) => b.text().trim() === 'Delete')
		const cloneBtn = activeMatrix.findAll('button').find((b) => b.text().trim() === 'Clone')
		expect(deleteBtn!.attributes('disabled')).toBeDefined()
		expect(cloneBtn!.attributes('disabled')).toBeDefined()

		expect(wrapper.text()).toContain('Save changes')
		expect(wrapper.text()).toContain('Cancel')

		const createPill = wrapper
			.findAll('button')
			.find((b) => b.text().trim() === 'Create' && !b.attributes('disabled'))
		expect(createPill).toBeTruthy()
		await createPill!.trigger('click')

		const cancelBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Cancel')
		await cancelBtn!.trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').text()).toContain('Unsaved changes?')

		const keepEditingBtn = wrapper
			.findAll('button')
			.find((b) => b.text().trim() === 'Keep editing')
		await keepEditingBtn!.trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)

		const saveBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Save changes')
		await saveBtn!.trigger('click')
		await flushPromises()
		expect(wrapper.find('[data-test="dialog"]').text()).toContain('Save role changes?')
	})

	it('requires non-empty role name in create mode and saves newly created role', async () => {
		const wrapper = mountRolePage()

		const createBtn = wrapper.findAll('button').find((b) => b.text().includes('Create role'))
		await createBtn!.trigger('click')

		const nameInput = wrapper.find('input[placeholder="Enter role name"]')
		expect(nameInput.exists()).toBe(true)

		const submitCreateBtn = () =>
			wrapper
				.findAll('button')
				.filter((b) => b.text().trim() === 'Create role')
				.at(-1)!

		expect(submitCreateBtn().attributes('disabled')).toBeDefined()

		await nameInput.setValue('Incident Lead')
		expect(submitCreateBtn().attributes('disabled')).toBeUndefined()

		await submitCreateBtn().trigger('click')
		await flushPromises()

		expect(wrapper.find('[data-test="dialog"]').text()).toContain('Create this role?')
		expect(wrapper.find('[data-test="dialog"]').text()).toContain('Incident Lead')

		const confirmCreateBtn = wrapper
			.find('[data-test="dialog"]')
			.findAll('button')
			.find((b) => b.text().trim() === 'Create role')
		await confirmCreateBtn!.trigger('click')
		await flushPromises()

		expect(wrapper.find('h1').text()).toBe('Incident Lead')
	})

	it('saves dirty create mode role via Unsaved changes modal instead of discarding it', async () => {
		const wrapper = mountRolePage()

		const createBtn = wrapper.findAll('button').find((b) => b.text().includes('Create role'))
		await createBtn!.trigger('click')

		const nameInput = wrapper.find('input[placeholder="Enter role name"]')
		await nameInput.setValue('Compliance Auditor')

		const operatorCard = wrapper
			.findAll('[role="button"]')
			.find((el) => el.text().includes('Operator'))
		await operatorCard!.trigger('click')
		await flushPromises()

		const dialog = wrapper.find('[data-test="dialog"]')
		expect(dialog.text()).toContain('Unsaved changes?')
		expect(dialog.text()).toContain('Compliance Auditor')

		const saveChangesBtn = dialog
			.findAll('button')
			.find((b) => b.text().trim() === 'Save changes')
		await saveChangesBtn!.trigger('click')
		await flushPromises()

		expect(wrapper.text()).toContain('13 total roles')
		expect(wrapper.find('h1').text()).toBe('Operator')

		const searchInput = wrapper.find('input[placeholder="Search roles"]')
		await searchInput.setValue('Compliance Auditor')
		expect(wrapper.text()).toContain('Compliance Auditor')
	})

	it('clones role into create mode with Copy suffix', async () => {
		const wrapper = mountRolePage()

		const activeMatrix = wrapper.find('[data-tab-content="pipeline_management"]')
		const cloneBtn = activeMatrix.findAll('button').find((b) => b.text().trim() === 'Clone')
		await cloneBtn!.trigger('click')

		const nameInput = wrapper.find('input[placeholder="Enter role name"]')
		expect((nameInput.element as HTMLInputElement).value).toBe('Admin (Copy)')
	})

	it('opens Delete role confirmation modal', async () => {
		const wrapper = mountRolePage()

		const activeMatrix = wrapper.find('[data-tab-content="pipeline_management"]')
		const deleteBtn = activeMatrix.findAll('button').find((b) => b.text().trim() === 'Delete')
		await deleteBtn!.trigger('click')
		await flushPromises()

		const dialog = wrapper.find('[data-test="dialog"]')
		expect(dialog.text()).toContain('Delete role?')
		expect(dialog.text()).toContain('Admin')
	})

	it('renders assigned users and opens reassign modal via RoleManagementPage', async () => {
		const tabWrapper = mount(RoleAssignedUsersTab, {
			props: {
				users: MOCK_ASSIGNED_USERS,
				assignableUsers: MOCK_ASSIGNABLE_USERS
			},
			global: { stubs: uiStubs }
		})

		expect(tabWrapper.text()).toContain('Faris Rahman')
		expect(tabWrapper.text()).toContain('12 assigned users · Showing 6 per page')

		const pageWrapper = mountRolePage()
		const candidateBtn = pageWrapper
			.find('[data-tab-content="assigned_users"]')
			.findAll('button')
			.find((b) => b.text().includes('Rudi Pratama'))
		expect(candidateBtn).toBeTruthy()
		await candidateBtn!.trigger('click')
		await flushPromises()

		const dialog = pageWrapper.find('[data-test="dialog"]')
		expect(dialog.exists()).toBe(true)
		expect(dialog.text()).toContain('Reassign user role?')
		expect(dialog.text()).toContain('Rudi Pratama is currently assigned to role Member.')
		expect(dialog.text()).toContain('reassign this user to role Admin?')
	})
})
