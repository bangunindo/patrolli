// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type {
	IRoleAssignedUser,
	IRoleModulePermissions,
	IRoleRecord,
	PermissionModuleKey
} from '@@/shared/types/role.type'

export const PERMISSION_MODULE_TABS: Array<{ key: PermissionModuleKey; label: string }> = [
	{ key: 'role_management', label: 'Role Management' },
	{ key: 'user_management', label: 'User Management' },
	{ key: 'config_management', label: 'Config Management' },
	{ key: 'pipeline_management', label: 'Pipeline Management' }
]

function buildDefaultPermissions(
	preset: 'full' | 'admin' | 'operator' | 'readonly' | 'empty'
): Record<PermissionModuleKey, IRoleModulePermissions> {
	const full = preset === 'full'
	const admin = preset === 'admin'
	const op = preset === 'operator'
	const ro = preset === 'readonly'

	return {
		role_management: {
			crud: [
				{
					id: 'role-definitions',
					resource: 'Role Definitions',
					create: full || admin,
					read: full || admin || op || ro,
					update: full || admin,
					delete: full
				},
				{
					id: 'role-assignments',
					resource: 'Role Assignments',
					create: full || admin,
					read: full || admin || op || ro,
					update: full || admin,
					delete: full || admin
				}
			],
			booleans: [
				{
					id: 'role-audit-export',
					resource: 'Export role audit logs',
					enabled: full || admin
				}
			],
			menuVisibility: [
				{
					id: 'role-menu',
					resource: 'Role Management menu',
					visible: full || admin
				}
			]
		},
		user_management: {
			crud: [
				{
					id: 'user-accounts',
					resource: 'User Accounts',
					create: full || admin,
					read: full || admin || op || ro,
					update: full || admin,
					delete: full
				},
				{
					id: 'sso-bindings',
					resource: 'SSO Bindings',
					create: full || admin,
					read: full || admin || ro,
					update: full || admin,
					delete: full
				}
			],
			booleans: [
				{
					id: 'user-password-reset',
					resource: 'Send password reset links',
					enabled: full || admin
				}
			],
			menuVisibility: [
				{
					id: 'user-menu',
					resource: 'User Management menu',
					visible: full || admin || op
				}
			]
		},
		config_management: {
			crud: [
				{
					id: 'hosts-config',
					resource: 'Hosts',
					create: full || admin || op,
					read: full || admin || op || ro,
					update: full || admin || op,
					delete: full || admin
				},
				{
					id: 'endpoints-config',
					resource: 'Endpoints & Listeners',
					create: full || admin || op,
					read: full || admin || op || ro,
					update: full || admin || op,
					delete: full || admin
				},
				{
					id: 'items-sinks-config',
					resource: 'Items & Sinks',
					create: full || admin || op,
					read: full || admin || op || ro,
					update: full || admin || op,
					delete: full || admin
				},
				{
					id: 'templates-config',
					resource: 'Templates',
					create: full || admin,
					read: full || admin || op || ro,
					update: full || admin,
					delete: full
				}
			],
			booleans: [
				{
					id: 'config-bulk-import',
					resource: 'Bulk configuration import',
					enabled: full || admin
				}
			],
			menuVisibility: [
				{
					id: 'config-menu-visibility',
					resource: 'Configuration menu',
					visible: full || admin || op
				}
			]
		},
		pipeline_management: {
			crud: [
				{
					id: 'pipeline-builder',
					resource: 'Pipeline Builder',
					create: full || admin,
					read: full || admin || op || ro,
					update: full || admin,
					delete: full || admin
				},
				{
					id: 'processor-management',
					resource: 'Processor Management',
					create: full || admin || op,
					read: full || admin || op || ro,
					update: full || op,
					delete: full
				},
				{
					id: 'deployment-setting',
					resource: 'Deployment Setting',
					create: full,
					read: full || ro,
					update: full,
					delete: full
				},
				{
					id: 'pipeline-execution',
					resource: 'Pipeline Execution',
					create: full || admin || op,
					read: full || op || ro,
					update: full || admin || op,
					delete: full
				}
			],
			booleans: [
				{
					id: 'pipeline-scheduling',
					resource: 'Pipeline scheduling',
					enabled: full || admin || op
				}
			],
			menuVisibility: [
				{
					id: 'pipeline-config-menu',
					resource: 'Pipeline menu',
					visible: full
				}
			]
		}
	}
}

export const MOCK_ASSIGNED_USERS: IRoleAssignedUser[] = [
	{ id: 'u-1', name: 'Faris Rahman', email: 'faris.rahman@patrolli.io' },
	{ id: 'u-2', name: 'Aditya Wibowo', email: 'aditya.wibowo@patrolli.io' },
	{ id: 'u-3', name: 'Nadia Putri', email: 'nadia.putri@patrolli.io' },
	{ id: 'u-4', name: 'Bianca Vance', email: 'bianca.vance@patrolli.io' },
	{ id: 'u-5', name: 'Raka Pratama', email: 'raka.pratama@patrolli.io' },
	{ id: 'u-6', name: 'Alya Putri', email: 'alya.putri@patrolli.io' },
	{ id: 'u-7', name: 'Nathan Kurniawan', email: 'nathan.kurniawan@patrolli.io' },
	{ id: 'u-8', name: 'Ryan Prasetyo', email: 'ryan.prasetyo@patrolli.io' },
	{ id: 'u-9', name: 'Julian Mahendra', email: 'julian.mahendra@patrolli.io' },
	{ id: 'u-10', name: 'Siti Nurhaliza', email: 'siti.nurhaliza@patrolli.io' },
	{ id: 'u-11', name: 'Dimas Saputra', email: 'dimas.saputra@patrolli.io' },
	{ id: 'u-12', name: 'Clara Wijaya', email: 'clara.wijaya@patrolli.io' }
]

export const MOCK_ASSIGNABLE_USERS: IRoleAssignedUser[] = [
	{
		id: 'u-20',
		name: 'Rudi Pratama',
		email: 'rudi.pratama@patrolli.io',
		currentRoleName: 'Member'
	},
	{
		id: 'u-21',
		name: 'Hendra Gunawan',
		email: 'hendra.gunawan@patrolli.io',
		currentRoleName: 'Operator'
	},
	{
		id: 'u-22',
		name: 'Maya Kusuma',
		email: 'maya.kusuma@patrolli.io',
		currentRoleName: 'Read-only Analyst'
	},
	{
		id: 'u-23',
		name: 'Bagas Setiawan',
		email: 'bagas.setiawan@patrolli.io',
		currentRoleName: 'Incident Responder'
	}
]

export function createEmptyRolePermissions(): Record<PermissionModuleKey, IRoleModulePermissions> {
	return buildDefaultPermissions('empty')
}

export const MOCK_ROLES: IRoleRecord[] = [
	{
		id: 'role-superadmin',
		name: 'Superadmin',
		type: 'default',
		usersCount: 1,
		updatedShort: 'Updated Nov 28',
		updatedFull: 'Nov 28, 2026',
		updatedBy: 'Faris Rahman',
		permissions: buildDefaultPermissions('full'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(0, 1)
	},
	{
		id: 'role-admin',
		name: 'Admin',
		type: 'default',
		usersCount: 12,
		updatedShort: 'Updated Nov 26',
		updatedFull: 'Nov 26, 2026',
		updatedBy: 'Faris Rahman',
		permissions: buildDefaultPermissions('admin'),
		assignedUsers: MOCK_ASSIGNED_USERS
	},
	{
		id: 'role-operator',
		name: 'Operator',
		type: 'default',
		usersCount: 3,
		updatedShort: 'Updated Nov 22',
		updatedFull: 'Nov 22, 2026',
		updatedBy: 'Nadia Putri',
		permissions: buildDefaultPermissions('operator'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(2, 5)
	},
	{
		id: 'role-member',
		name: 'Member',
		type: 'default',
		usersCount: 2,
		updatedShort: 'Updated Nov 18',
		updatedFull: 'Nov 18, 2026',
		updatedBy: 'Nadia Putri',
		permissions: buildDefaultPermissions('readonly'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(4, 6)
	},
	{
		id: 'role-incident-responder',
		name: 'Incident Responder',
		type: 'custom',
		usersCount: 3,
		updatedShort: 'Updated Dec 1',
		updatedFull: 'Dec 1, 2026',
		updatedBy: 'Bianca Vance',
		permissions: buildDefaultPermissions('operator'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(1, 4)
	},
	{
		id: 'role-readonly-analyst',
		name: 'Read-only Analyst',
		type: 'custom',
		usersCount: 5,
		updatedShort: 'Updated Nov 30',
		updatedFull: 'Nov 30, 2026',
		updatedBy: 'Bianca Vance',
		permissions: buildDefaultPermissions('readonly'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(5, 10)
	},
	{
		id: 'role-pipeline-architect',
		name: 'Pipeline Architect',
		type: 'custom',
		usersCount: 2,
		updatedShort: 'Updated Nov 25',
		updatedFull: 'Nov 25, 2026',
		updatedBy: 'Faris Rahman',
		permissions: buildDefaultPermissions('admin'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(0, 2)
	},
	{
		id: 'role-security-auditor',
		name: 'Security Auditor',
		type: 'custom',
		usersCount: 2,
		updatedShort: 'Updated Nov 21',
		updatedFull: 'Nov 21, 2026',
		updatedBy: 'Aditya Wibowo',
		permissions: buildDefaultPermissions('readonly'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(3, 5)
	},
	{
		id: 'role-sre-lead',
		name: 'SRE Lead',
		type: 'custom',
		usersCount: 4,
		updatedShort: 'Updated Nov 19',
		updatedFull: 'Nov 19, 2026',
		updatedBy: 'Faris Rahman',
		permissions: buildDefaultPermissions('operator'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(2, 6)
	},
	{
		id: 'role-cluster-maintainer',
		name: 'Cluster Maintainer',
		type: 'custom',
		usersCount: 3,
		updatedShort: 'Updated Nov 15',
		updatedFull: 'Nov 15, 2026',
		updatedBy: 'Raka Pratama',
		permissions: buildDefaultPermissions('operator'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(6, 9)
	},
	{
		id: 'role-telemetry-viewer',
		name: 'Telemetry Viewer',
		type: 'custom',
		usersCount: 6,
		updatedShort: 'Updated Nov 12',
		updatedFull: 'Nov 12, 2026',
		updatedBy: 'Alya Putri',
		permissions: buildDefaultPermissions('readonly'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(4, 10)
	},
	{
		id: 'role-support-engineer',
		name: 'Support Engineer',
		type: 'custom',
		usersCount: 2,
		updatedShort: 'Updated Nov 10',
		updatedFull: 'Nov 10, 2026',
		updatedBy: 'Nadia Putri',
		permissions: buildDefaultPermissions('readonly'),
		assignedUsers: MOCK_ASSIGNED_USERS.slice(8, 10)
	}
]
