// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export type RoleType = 'default' | 'custom'

export type PermissionModuleKey =
	| 'role_management'
	| 'user_management'
	| 'config_management'
	| 'pipeline_management'

export type RoleDetailTabKey = PermissionModuleKey | 'assigned_users'

export type CrudAction = 'create' | 'read' | 'update' | 'delete'

export interface IRoleCrudPermission {
	id: string
	resource: string
	create: boolean
	read: boolean
	update: boolean
	delete: boolean
}

export interface IRoleBooleanPermission {
	id: string
	resource: string
	enabled: boolean
}

export interface IRoleMenuVisibilityPermission {
	id: string
	resource: string
	visible: boolean
}

export interface IRoleModulePermissions {
	crud: IRoleCrudPermission[]
	booleans: IRoleBooleanPermission[]
	menuVisibility: IRoleMenuVisibilityPermission[]
}

export interface IRoleAssignedUser {
	id: string
	name: string
	email: string
	currentRoleName?: string
}

export interface IRoleRecord {
	id: string
	name: string
	type: RoleType
	usersCount: number
	updatedShort: string
	updatedFull: string
	updatedBy: string
	permissions: Record<PermissionModuleKey, IRoleModulePermissions>
	assignedUsers: IRoleAssignedUser[]
}
