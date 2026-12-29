<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppBulkActionBar from '@/components/app/AppBulkActionBar.vue'
import AppModalBulkStatus, { type IBulkStatusOption } from '@/components/app/AppModalBulkStatus.vue'
import AppTable from '@/components/app/AppTable.vue'
import { useTableBulkActions } from '@/composables/useTableBulkActions'
import { useUsersStore } from '@/stores/users.store'
import appHelper from '@/app/helpers/app.helper'
import { makeClusterCompositeKey, parseClusterCompositeKey } from '@/app/helpers/cluster.helper'
import { formatUtcDate } from '@/app/helpers/date.helper'
import type { IUserRecord } from '@@/shared/types/user.type'
import { storeToRefs } from 'pinia'

const emit = defineEmits<{
	paginate: [payload: { limit: number; offset: number; page: number }]
	'sync-page': [payload: { limit: number; offset: number; page: number }]
	sort: [payload: { key: string | null; order: 'asc' | 'desc' | null }]
}>()

const route = useRoute()
const usersStore = useUsersStore()
const { filteredUsers, loading, pagination } = storeToRefs(usersStore)

const getClusterUrls = () => appHelper.getClusterUrls(route.query.cluster as string)
const getUserKey = (user: IUserRecord) => makeClusterCompositeKey(user.user_id, user.cluster_url)

const userBulkStatusOptions: IBulkStatusOption[] = [
	{
		value: 1,
		label: 'Active',
		description: 'Activate selected users',
		dotClass: 'bg-emerald-500'
	},
	{
		value: 0,
		label: 'Inactive',
		description: 'Deactivate selected users',
		dotClass: 'bg-rose-500'
	}
]

const {
	selectedItems: selectedUsers,
	effectiveSelectedCount,
	showSelectAllButton,
	selectionScopeLabel,
	clearSelection,
	selectAll: onSelectAllPages,
	onUpdateSelected,
	syncWithCurrentItems,
	removeKey: removeSelectedUserKey,
	removeKeysByPredicate: removeSelectedUserKeysByPredicate,
	showBulkStatusModal,
	bulkActionLoading,
	bulkStatusProgressText,
	onConfirmBulkStatus,
	onBulkDelete
} = useTableBulkActions<IUserRecord>({
	items: () => filteredUsers.value,
	totalRecords: () => pagination.value.totalRecords,
	getKey: getUserKey,
	fetchAllMatching: () => usersStore.fetchAllMatchingUsers(getClusterUrls()),
	singularLabel: 'user',
	pluralLabel: 'users',
	updateStatus: (targets, status, onProgress) =>
		usersStore.bulkUpdateUserStatus(targets, status, onProgress),
	deleteItems: (targets, onProgress) => usersStore.bulkDeleteUsers(targets, onProgress),
	onRefetch: refetchUsersAndClampPage
})

usersStore.$onAction((context) => {
	if (context.name === 'fetchUsers') {
		context.after(() => {
			syncWithCurrentItems()
		})
	} else if (context.name === 'deleteUser') {
		const [userId, clusterURLs] = context.args as [string, string[]?]
		context.after((result) => {
			if (
				result === undefined ||
				(typeof result === 'object' &&
					result !== null &&
					'success' in result &&
					(result as { success?: boolean }).success === false)
			) {
				return
			}
			if (clusterURLs?.[0]) {
				removeSelectedUserKey(makeClusterCompositeKey(userId, clusterURLs[0]))
				return
			}
			removeSelectedUserKeysByPredicate((key) => parseClusterCompositeKey(key).id === userId)
		})
	}
})

const currentSortColumnKey = computed(() => {
	if (usersStore.filter.order_by === 'username') return 'user'
	if (usersStore.filter.order_by === 'last_updated') return 'last_updated'
	return null
})

const columns = [
	{
		key: 'user',
		title: 'USERNAME',
		sortable: true,
		width: '240px'
	},
	{
		key: 'email',
		title: 'EMAIL',
		width: '200px'
	},
	{
		key: 'cluster',
		title: 'CLUSTER',
		width: '180px'
	},
	{
		key: 'allow_sso',
		title: 'ALLOW SSO',
		width: '130px'
	},
	{
		key: 'last_updated',
		title: 'LAST UPDATED',
		sortable: true,
		width: '170px'
	},
	{
		key: 'status',
		title: 'STATUS',
		width: '110px'
	}
]

const getClusterDisplay = (val?: string): string => {
	if (!val) return ''
	return appHelper.getClusterName(val) || val
}

const defaultClusterName = computed(() => appHelper.getDefaultClusterDisplay())

const getInitials = (name?: string | null): string => {
	if (!name) return 'U'
	const parts = name.trim().split(/\s+/)
	if (parts.length >= 2) {
		return (parts[0][0] + parts[1][0]).toUpperCase()
	}
	return name.substring(0, 2).toUpperCase()
}

const getAvatarBg = (username: string): string => {
	const colors = [
		'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
		'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300',
		'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
		'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
		'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300'
	]
	let hash = 0
	for (let i = 0; i < username.length; i++) {
		hash = username.charCodeAt(i) + ((hash << 5) - hash)
	}
	const index = Math.abs(hash) % colors.length
	return colors[index]
}

const onPagination = (payload: { limit: number; offset: number; page: number }) => {
	emit('paginate', payload)
}

const onSort = (payload: { key: string | null; order: 'asc' | 'desc' | null }) => {
	emit('sort', payload)
}

const onView = (user: IUserRecord) => {
	usersStore.toggleModalDetail(true, user)
}

const onEdit = (user: IUserRecord) => {
	usersStore.toggleModalForm(true, user)
}

const onDeactivate = (user: IUserRecord) => {
	const action = Number(user.adm_status) === 1 ? 'deactivate' : 'activate'
	usersStore.toggleModalDelete(true, user, action)
}

const onDelete = (user: IUserRecord) => {
	usersStore.toggleModalDelete(true, user, 'delete')
}

async function refetchUsersAndClampPage() {
	await usersStore.fetchUsers(getClusterUrls())
	if (
		!usersStore.tableError &&
		usersStore.users.length === 0 &&
		usersStore.pagination.currentPage > 1
	) {
		const total = usersStore.pagination.totalRecords
		const rows = Math.max(1, usersStore.pagination.rows)
		const lastPage = total > 0 ? Math.max(1, Math.ceil(total / rows)) : 1
		if (total > 0) {
			emit('paginate', {
				limit: rows,
				offset: (lastPage - 1) * rows,
				page: lastPage
			})
		} else {
			usersStore.pagination.currentPage = 1
			usersStore.filter.offset = 0
			emit('sync-page', {
				limit: rows,
				offset: 0,
				page: 1
			})
		}
	}
}

defineExpose({
	clearSelection
})
</script>

<template>
	<div class="flex flex-col gap-4 lg:min-h-0">
		<AppBulkActionBar
			v-if="effectiveSelectedCount > 0"
			:selected-count="effectiveSelectedCount"
			:total-count="pagination.totalRecords"
			:show-select-all="showSelectAllButton"
			:scope-label="selectionScopeLabel"
			:loading="bulkActionLoading"
			singular-label="user"
			plural-label="users"
			test-id="user-bulk-action-bar"
			@select-all="onSelectAllPages"
			@unselect-all="clearSelection"
			@update-status="showBulkStatusModal = true"
			@delete="onBulkDelete"
		/>

		<AppTable
			:columns="columns"
			:data="filteredUsers"
			:loading="loading.table"
			:has-error="Boolean(usersStore.tableError)"
			:selected="selectedUsers"
			:selection-key="getUserKey"
			:use-selection="true"
			:use-action="true"
			:pagination="pagination"
			entity-label="users"
			:sort-key="currentSortColumnKey"
			:sort-order="usersStore.filter.order_dir ?? null"
			@update:selected="onUpdateSelected"
			@update:page="onPagination"
			@update:sort="onSort"
		>
			<template #col.user="{ data }">
				<div class="flex items-center gap-3 py-1">
					<div
						class="w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0"
						:class="getAvatarBg(data.username)"
					>
						{{ getInitials(data.display_name || data.username) }}
					</div>
					<div class="flex flex-col min-w-0">
						<span
							class="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate"
						>
							{{ data.display_name || data.username }}
						</span>
						<span class="text-xs text-gray-500 truncate"> @{{ data.username }} </span>
					</div>
				</div>
			</template>

			<template #col.email="{ data }">
				<span class="text-xs text-gray-600 dark:text-gray-400 truncate">
					{{ data.email || '-' }}
				</span>
			</template>

			<template #col.cluster="{ data }">
				<div class="flex flex-wrap items-center gap-1.5 py-1">
					<span
						v-if="data.cluster_name || data.cluster_url"
						class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
					>
						{{ getClusterDisplay(data.cluster_name || data.cluster_url) }}
					</span>
					<template v-else-if="data.clusters && data.clusters.length > 0">
						<span
							v-for="(c, idx) in data.clusters"
							:key="idx"
							class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
						>
							{{ getClusterDisplay(c) }}
						</span>
					</template>
					<span
						v-else
						class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-50 text-gray-600 dark:bg-gray-800/60 dark:text-gray-400 border border-gray-200 dark:border-gray-700"
					>
						{{ defaultClusterName }}
					</span>
				</div>
			</template>

			<template #col.allow_sso="{ data }">
				<span
					v-if="Boolean(data.allow_sso)"
					class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800"
				>
					Allowed
				</span>
				<span
					v-else
					class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700"
				>
					Not Allowed
				</span>
			</template>

			<template #col.last_updated="{ data }">
				<span class="text-xs text-gray-600 dark:text-gray-400">
					{{ formatUtcDate(data.last_updated) }}
				</span>
			</template>

			<template #col.status="{ data }">
				<div class="flex items-center gap-1.5">
					<span
						class="w-2 h-2 rounded-full"
						:class="data.adm_status === 1 ? 'bg-emerald-500' : 'bg-gray-400'"
					></span>
					<span
						class="text-xs font-medium"
						:class="
							data.adm_status === 1
								? 'text-emerald-700 dark:text-emerald-400'
								: 'text-gray-500'
						"
					>
						{{ data.adm_status === 1 ? 'Active' : 'Inactive' }}
					</span>
				</div>
			</template>

			<template #col.action="prop">
				<div class="flex flex-row justify-end">
					<UiDropdownMenu>
						<UiDropdownMenuTrigger as-child>
							<UiButton size="icon" variant="outline" class="h-8 w-8">
								<UiIcon name="dots-vertical" class="w-4 h-4" />
							</UiButton>
						</UiDropdownMenuTrigger>

						<UiDropdownMenuContent align="end" class="w-48 p-1.5">
							<UiDropdownMenuItem
								class="cursor-pointer text-sm"
								@click="onView(prop.data)"
							>
								<span>View</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer text-sm"
								@click="onEdit(prop.data)"
							>
								<span>Edit</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer text-sm"
								@click="onDeactivate(prop.data)"
							>
								<span>{{
									Number(prop.data.adm_status) === 1
										? 'Deactivate Account'
										: 'Activate Account'
								}}</span>
							</UiDropdownMenuItem>
							<UiDropdownMenuItem
								class="cursor-pointer text-sm text-destructive focus:text-destructive font-medium"
								@click="onDelete(prop.data)"
							>
								<span>Delete</span>
							</UiDropdownMenuItem>
						</UiDropdownMenuContent>
					</UiDropdownMenu>
				</div>
			</template>
		</AppTable>

		<AppModalBulkStatus
			:show-modal="showBulkStatusModal"
			:selected-count="effectiveSelectedCount"
			:loading="bulkActionLoading"
			:progress-text="bulkStatusProgressText"
			title="Update User Status"
			singular-label="user"
			plural-label="users"
			radio-name="bulk_user_status"
			:options="userBulkStatusOptions"
			@dismiss="showBulkStatusModal = false"
			@confirm="onConfirmBulkStatus"
		/>
	</div>
</template>
