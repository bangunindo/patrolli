<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import RoleAssignedUsersTab from '@/components/roles/RoleAssignedUsersTab.vue'
import RoleListPanel from '@/components/roles/RoleListPanel.vue'
import RolePermissionsMatrix from '@/components/roles/RolePermissionsMatrix.vue'
import {
	createEmptyRolePermissions,
	MOCK_ASSIGNABLE_USERS,
	MOCK_ROLES,
	PERMISSION_MODULE_TABS
} from '@/components/roles/role-management.mock'
import { useConfirm } from '@/composables/useConfirm'
import type { IConfirmDescriptionSegment } from '@@/shared/types/confirm.type'
import type {
	CrudAction,
	IRoleAssignedUser,
	IRoleModulePermissions,
	IRoleRecord,
	PermissionModuleKey,
	RoleDetailTabKey
} from '@@/shared/types/role.type'
import { computed, onUnmounted, ref } from 'vue'

definePageMeta({
	layout: 'user-management',
	requiresAuth: true
})

const { confirm, closeConfirm } = useConfirm()

const clonePermissions = (
	source: Record<PermissionModuleKey, IRoleModulePermissions>
): Record<PermissionModuleKey, IRoleModulePermissions> => JSON.parse(JSON.stringify(source))

const roles = ref<IRoleRecord[]>(JSON.parse(JSON.stringify(MOCK_ROLES)))
const selectedRoleId = ref<string>(roles.value[1]?.id ?? roles.value[0]?.id ?? '')
const activeTab = ref<RoleDetailTabKey>('pipeline_management')
const mode = ref<'readonly' | 'edit' | 'create'>('readonly')
const isDirty = ref(false)

const draftRoleName = ref('')
const draftPermissions = ref<Record<PermissionModuleKey, IRoleModulePermissions>>(
	createEmptyRolePermissions()
)

const selectedRole = computed<IRoleRecord | null>(() => {
	return roles.value.find((r) => r.id === selectedRoleId.value) ?? roles.value[0] ?? null
})

const isEditable = computed(() => mode.value === 'edit' || mode.value === 'create')
const canSubmitCreate = computed(() => draftRoleName.value.trim().length > 0)

const displayedPermissions = computed<Record<PermissionModuleKey, IRoleModulePermissions>>(() => {
	if (isEditable.value) return draftPermissions.value
	return selectedRole.value?.permissions ?? createEmptyRolePermissions()
})

const commitEditSave = () => {
	if (selectedRole.value && mode.value === 'edit') {
		selectedRole.value.permissions = clonePermissions(draftPermissions.value)
	}
	mode.value = 'readonly'
	isDirty.value = false
}

const commitCreateRole = (): boolean => {
	const trimmedName = draftRoleName.value.trim()
	if (!trimmedName) return false

	const newRole: IRoleRecord = {
		id: `role-custom-${Date.now()}`,
		name: trimmedName,
		type: 'custom',
		usersCount: 0,
		updatedShort: 'Updated just now',
		updatedFull: 'Dec 8, 2026',
		updatedBy: 'Current User',
		permissions: clonePermissions(draftPermissions.value),
		assignedUsers: []
	}
	roles.value.push(newRole)
	selectedRoleId.value = newRole.id
	mode.value = 'readonly'
	isDirty.value = false
	return true
}

const guardUnsavedChanges = async (): Promise<boolean> => {
	if (!isEditable.value || !isDirty.value) return true

	const targetName =
		mode.value === 'create'
			? draftRoleName.value.trim() || 'New Role'
			: selectedRole.value?.name || ''

	if (mode.value === 'create' && !canSubmitCreate.value) {
		const result = await confirm({
			title: 'Unsaved changes?',
			badge: 'Unsaved',
			description: `You have unsaved changes to the ${targetName} role. Discard them before leaving?`,
			cancelText: 'Keep editing',
			confirmText: 'Discard changes',
			confirmVariant: 'destructive'
		})
		if (result === 'confirm') {
			mode.value = 'readonly'
			isDirty.value = false
			return true
		}
		return false
	}

	const result = await confirm({
		title: 'Unsaved changes?',
		badge: 'Unsaved',
		description: `You have unsaved changes to the ${targetName} role. Save them before leaving?`,
		cancelText: 'Keep editing',
		secondaryText: 'Discard changes',
		secondaryVariant: 'destructive-outline',
		confirmText: 'Save changes'
	})

	if (result === 'confirm') {
		if (mode.value === 'edit') {
			commitEditSave()
		} else {
			commitCreateRole()
		}
		return true
	}

	if (result === 'secondary') {
		mode.value = 'readonly'
		isDirty.value = false
		return true
	}

	return false
}

const handleSelectRole = async (role: IRoleRecord) => {
	if (role.id === selectedRoleId.value && mode.value !== 'create') return
	if (!(await guardUnsavedChanges())) return
	selectedRoleId.value = role.id
	mode.value = 'readonly'
	isDirty.value = false
}

const enterEditMode = () => {
	if (!selectedRole.value) return
	draftPermissions.value = clonePermissions(selectedRole.value.permissions)
	mode.value = 'edit'
	isDirty.value = false
}

const startCreateMode = async () => {
	if (!(await guardUnsavedChanges())) return
	draftRoleName.value = ''
	draftPermissions.value = createEmptyRolePermissions()
	mode.value = 'create'
	isDirty.value = false
	if (activeTab.value === 'assigned_users') {
		activeTab.value = 'pipeline_management'
	}
}

const handleCloneRole = async (role: IRoleRecord) => {
	if (!(await guardUnsavedChanges())) return
	draftRoleName.value = `${role.name} (Copy)`
	draftPermissions.value = clonePermissions(role.permissions)
	mode.value = 'create'
	isDirty.value = true
	if (activeTab.value === 'assigned_users') {
		activeTab.value = 'pipeline_management'
	}
}

const handleCancelEdit = async () => {
	if (!(await guardUnsavedChanges())) return
	mode.value = 'readonly'
	isDirty.value = false
}

const openDeleteModal = async (role?: IRoleRecord) => {
	const target = role ?? selectedRole.value
	if (!target) return

	const roleTypeLabel = target.type === 'default' ? 'Default' : 'Custom'
	const userWord = target.usersCount === 1 ? 'user' : 'users'

	await confirm({
		title: 'Delete role?',
		badge: roleTypeLabel,
		description: `Delete ${target.name}? This ${roleTypeLabel.toLowerCase()} role is assigned to ${target.usersCount} ${userWord}. This action cannot be undone.`,
		cancelText: 'Cancel',
		confirmText: 'Delete role',
		confirmVariant: 'destructive'
	})
}

const openSaveOrCreateModal = async () => {
	if (mode.value === 'create') {
		if (!canSubmitCreate.value) return
		const result = await confirm({
			title: 'Create this role?',
			badge: 'Create',
			description: [
				{ text: 'Create role ' },
				{ text: draftRoleName.value.trim(), strong: true },
				{ text: ' with the selected permissions?' }
			],
			cancelText: 'Cancel',
			confirmText: 'Create role'
		})
		if (result === 'confirm') {
			commitCreateRole()
		}
		return
	}

	const result = await confirm({
		title: 'Save role changes?',
		badge: 'Confirm',
		description: `Save changes to the ${selectedRole.value?.name || ''} role?`,
		cancelText: 'Cancel',
		confirmText: 'Save changes'
	})
	if (result === 'confirm') {
		commitEditSave()
	}
}

const openReassignModal = async (user: IRoleAssignedUser) => {
	const targetRoleName = selectedRole.value?.name || ''
	const description: IConfirmDescriptionSegment[] = user.currentRoleName
		? [
				{ text: `${user.name} is currently assigned to role ` },
				{ text: user.currentRoleName, strong: true },
				{ text: '. Are you sure you want to reassign this user to role ' },
				{ text: targetRoleName, strong: true },
				{ text: '?' }
			]
		: [
				{ text: `Are you sure you want to assign ${user.name} to role ` },
				{ text: targetRoleName, strong: true },
				{ text: '?' }
			]

	await confirm({
		title: 'Reassign user role?',
		description,
		cancelText: 'Cancel',
		confirmText: 'Confirm'
	})
}

const handleToggleCrud = (
	moduleKey: PermissionModuleKey,
	payload: { id: string; action: CrudAction | 'all' }
) => {
	if (!isEditable.value) return
	const row = draftPermissions.value[moduleKey].crud.find((r) => r.id === payload.id)
	if (!row) return

	if (payload.action === 'all') {
		const nextState = !(row.create && row.read && row.update && row.delete)
		row.create = nextState
		row.read = nextState
		row.update = nextState
		row.delete = nextState
	} else {
		row[payload.action] = !row[payload.action]
	}
	isDirty.value = true
}

const handleToggleBoolean = (
	moduleKey: PermissionModuleKey,
	payload: { id: string; enabled: boolean }
) => {
	if (!isEditable.value) return
	const item = draftPermissions.value[moduleKey].booleans.find((b) => b.id === payload.id)
	if (!item) return
	item.enabled = payload.enabled
	isDirty.value = true
}

const handleToggleMenu = (
	moduleKey: PermissionModuleKey,
	payload: { id: string; visible: boolean }
) => {
	if (!isEditable.value) return
	const menu = draftPermissions.value[moduleKey].menuVisibility.find((m) => m.id === payload.id)
	if (!menu) return
	menu.visible = payload.visible
	isDirty.value = true
}

onUnmounted(() => {
	closeConfirm()
})
</script>

<template>
	<div class="w-full min-w-0 flex flex-col lg:flex-row gap-4 viewport-lock-fill">
		<RoleListPanel
			:roles="roles"
			:selected-role-id="mode === 'create' ? null : selectedRoleId"
			@select="handleSelectRole"
			@create="startCreateMode"
			@clone="handleCloneRole"
			@delete="openDeleteModal"
		/>

		<div
			class="flex-1 min-w-0 bg-card text-card-foreground border border-border rounded-xl p-6 shadow-xs flex flex-col gap-5 viewport-lock-card"
		>
			<div class="flex flex-col gap-2 shrink-0">
				<div v-if="mode === 'create'" class="flex flex-wrap items-center gap-2.5">
					<UiInput
						v-model="draftRoleName"
						placeholder="Enter role name"
						class="h-9 max-w-[260px] text-base font-semibold"
						@update:model-value="isDirty = true"
					/>
					<UiBadge variant="secondary" class="font-medium text-xs">Custom</UiBadge>
					<span class="text-xs text-muted-foreground">
						Configure permissions for the new role
					</span>
				</div>

				<div v-else-if="selectedRole" class="flex flex-wrap items-center gap-2.5">
					<h1 class="text-xl font-bold tracking-tight text-foreground">
						{{ selectedRole.name }}
					</h1>
					<UiBadge variant="secondary" class="font-medium text-xs capitalize">
						{{ selectedRole.type }}
					</UiBadge>
					<span class="text-xs text-muted-foreground">
						Last updated {{ selectedRole.updatedFull }} · Updated by
						{{ selectedRole.updatedBy }}
					</span>
				</div>
			</div>

			<UiSeparator class="shrink-0" />

			<UiTabs v-model="activeTab" class="flex-1 min-h-0 flex flex-col gap-4">
				<UiTabsList
					class="w-full justify-start rounded-none border-b border-border bg-transparent p-0 h-auto gap-6 overflow-x-auto shrink-0"
				>
					<UiTabsTrigger
						v-for="tab in PERMISSION_MODULE_TABS"
						:key="tab.key"
						:value="tab.key"
						class="rounded-none border-b-2 border-transparent px-0 pb-2.5 pt-1 text-sm font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
					>
						{{ tab.label }}
					</UiTabsTrigger>

					<UiTabsTrigger
						v-if="mode !== 'create'"
						value="assigned_users"
						class="rounded-none border-b-2 border-transparent px-0 pb-2.5 pt-1 text-sm font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none gap-2"
					>
						<span>Assigned Users</span>
						<span
							class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold transition-colors"
							:class="
								activeTab === 'assigned_users'
									? 'bg-primary text-primary-foreground'
									: 'bg-muted text-muted-foreground'
							"
						>
							{{ selectedRole?.usersCount ?? 0 }}
						</span>
					</UiTabsTrigger>
				</UiTabsList>

				<UiTabsContent
					v-for="tab in PERMISSION_MODULE_TABS"
					:key="tab.key"
					:value="tab.key"
					class="flex-1 min-h-0 mt-0 data-[state=active]:flex data-[state=active]:flex-col data-[state=inactive]:hidden"
				>
					<RolePermissionsMatrix
						:permissions="displayedPermissions[tab.key]"
						:editable="isEditable"
						:is-creating="mode === 'create'"
						@toggle-crud="(payload) => handleToggleCrud(tab.key, payload)"
						@toggle-boolean="(payload) => handleToggleBoolean(tab.key, payload)"
						@toggle-menu="(payload) => handleToggleMenu(tab.key, payload)"
						@delete="openDeleteModal()"
						@clone="selectedRole && handleCloneRole(selectedRole)"
						@edit="enterEditMode"
					/>
				</UiTabsContent>

				<UiTabsContent
					v-if="mode !== 'create'"
					value="assigned_users"
					class="flex-1 min-h-0 mt-0 data-[state=active]:flex data-[state=active]:flex-col data-[state=inactive]:hidden"
				>
					<RoleAssignedUsersTab
						:users="selectedRole?.assignedUsers ?? []"
						:assignable-users="MOCK_ASSIGNABLE_USERS"
						@select-assign-user="openReassignModal"
					/>
				</UiTabsContent>
			</UiTabs>

			<div
				class="pt-3 border-t border-border flex items-center justify-between gap-3 shrink-0"
			>
				<span v-if="!isEditable" class="text-xs text-muted-foreground">
					Read-only mode · Select Edit to change access.
				</span>
				<span v-else class="text-xs text-muted-foreground">
					{{
						mode === 'create'
							? 'Create mode · Configure permissions then save.'
							: 'Edit mode · Review changes before saving.'
					}}
				</span>

				<div v-if="isEditable" class="flex items-center gap-2">
					<UiButton
						variant="outline"
						size="sm"
						class="h-9 px-4"
						@click="handleCancelEdit"
					>
						Cancel
					</UiButton>
					<UiButton
						size="sm"
						class="h-9 px-4"
						:disabled="mode === 'create' && !canSubmitCreate"
						@click="openSaveOrCreateModal"
					>
						{{ mode === 'create' ? 'Create role' : 'Save changes' }}
					</UiButton>
				</div>
			</div>
		</div>
	</div>
</template>
