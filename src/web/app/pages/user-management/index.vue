<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { watchDebounced } from '@vueuse/core'
import { onMounted, onUnmounted, ref } from 'vue'
import UserStatsCards from '@/components/users/UserStatsCards.vue'
import UserToolbar from '@/components/users/UserToolbar.vue'
import UserTable from '@/components/users/UserTable.vue'
import ModalUserForm from '@/components/users/ModalUserForm.vue'
import ModalDeleteUser from '@/components/users/ModalDeleteUser.vue'
import ModalUserDetail from '@/components/users/ModalUserDetail.vue'
import { useUrlFilterSync } from '@/composables/useUrlFilterSync'
import { useAppStore } from '@/stores/app.store'
import { useUsersStore } from '@/stores/users.store'

definePageMeta({
	layout: 'user-management',
	requiresAuth: true
})

const appStore = useAppStore()
const usersStore = useUsersStore()
const userTableRef = ref<InstanceType<typeof UserTable> | null>(null)

const userUrlSync = useUrlFilterSync(
	{
		username: { type: 'string' }
	},
	{
		allowedSortKeys: ['username', 'last_updated']
	}
)

let lastFetchedUsername = usersStore.filter.username ?? ''

function syncUrl() {
	userUrlSync.syncToRoute({
		filters: {
			username: usersStore.filter.username
		},
		page: usersStore.pagination.currentPage,
		limit: usersStore.pagination.rows,
		order_by: usersStore.filter.order_by,
		order_dir: usersStore.filter.order_dir
	})
}

function applyRouteState(parsed: ReturnType<typeof userUrlSync.readFromRoute>) {
	usersStore.filter.username = parsed.filters.username
	lastFetchedUsername = parsed.filters.username ?? ''
	usersStore.pagination.currentPage = parsed.page
	usersStore.pagination.rows = parsed.limit
	usersStore.filter.limit = parsed.limit
	usersStore.filter.offset = (parsed.page - 1) * parsed.limit
	usersStore.filter.order_by = parsed.order_by as 'username' | 'last_updated' | undefined
	usersStore.filter.order_dir = parsed.order_dir
}

userUrlSync.watchExternalRouteChange((parsed) => {
	userTableRef.value?.clearSelection()
	applyRouteState(parsed)
	usersStore.fetchUsers()
})

watchDebounced(
	() => usersStore.filter.username,
	(newUsername) => {
		const normalized = (newUsername ?? '').trim()
		if (normalized === lastFetchedUsername) return
		lastFetchedUsername = normalized
		userTableRef.value?.clearSelection()
		usersStore.filter.offset = 0
		usersStore.pagination.currentPage = 1
		syncUrl()
		usersStore.fetchUsers()
	},
	{
		debounce: 500
	}
)

const onResetFilter = () => {
	userTableRef.value?.clearSelection()
	usersStore.filter.username = undefined
	lastFetchedUsername = ''
	usersStore.filter.offset = 0
	usersStore.pagination.currentPage = 1
	syncUrl()
	usersStore.fetchUsers()
}

const onPagination = (payload: { limit: number; offset: number; page: number }) => {
	if (usersStore.filter.offset === payload.offset && usersStore.filter.limit === payload.limit) {
		return
	}
	usersStore.filter.limit = payload.limit
	usersStore.filter.offset = payload.offset
	usersStore.pagination.currentPage = payload.page
	usersStore.pagination.rows = payload.limit
	syncUrl()
	usersStore.fetchUsers()
}

const onSyncPage = (payload: { limit: number; offset: number; page: number }) => {
	usersStore.filter.limit = payload.limit
	usersStore.filter.offset = payload.offset
	usersStore.pagination.currentPage = payload.page
	usersStore.pagination.rows = payload.limit
	syncUrl()
}

const onSort = (payload: { key: string | null; order: 'asc' | 'desc' | null }) => {
	if (payload.key === 'user') {
		usersStore.filter.order_by = 'username'
	} else if (payload.key === 'last_updated') {
		usersStore.filter.order_by = 'last_updated'
	} else {
		usersStore.filter.order_by = undefined
	}
	usersStore.filter.order_dir = payload.order ?? undefined
	syncUrl()
	usersStore.fetchUsers()
}

onMounted(() => {
	applyRouteState(userUrlSync.readFromRoute())
	usersStore.fetchUsers()
})

onUnmounted(() => {
	lastFetchedUsername = ''
	usersStore.resetFilter()
	usersStore.currentUser = null
})

const handleSuccessNotification = (message: string) => {
	appStore.notificationItems.unshift({
		title: 'User Management',
		description: message,
		type: 'success',
		variant: 'outline',
		dateAdded: new Date()
	})
}
</script>

<template>
	<div class="w-full min-w-0 viewport-lock-fill">
		<AppLayoutPageContainer>
			<AppLayoutPageHeader
				title="User Management"
				description="Overview of platform access and user credentials on this cluster."
			>
				<template #actions>
					<UiButton
						variant="outline"
						class="gap-1.5 shadow-xs"
						:disabled="usersStore.loading.table"
						@click="usersStore.fetchUsers()"
					>
						<UiIcon
							name="refresh"
							size="16px"
							:class="{ 'animate-spin': usersStore.loading.table }"
						/>
						<span>Refresh</span>
					</UiButton>

					<UiButton @click="usersStore.toggleModalForm(true)">
						<UiIcon name="plus" size="16px" />
						<span>Create User</span>
					</UiButton>
				</template>
			</AppLayoutPageHeader>

			<div
				v-if="usersStore.error"
				class="shrink-0 p-3 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 text-xs flex items-center justify-between"
			>
				<div class="flex items-center gap-2">
					<UiIcon name="alert-circle-outline" size="16px" />
					<span>{{ usersStore.error }}</span>
				</div>
				<UiButton
					variant="outline"
					size="sm"
					class="h-7 text-xs border-destructive/30 text-destructive hover:bg-destructive/10"
					@click="usersStore.fetchUsers()"
				>
					Retry
				</UiButton>
			</div>

			<div class="shrink-0">
				<UserStatsCards />
			</div>

			<div class="shrink-0">
				<UserToolbar @reset="onResetFilter" />
			</div>

			<div class="w-full flex flex-col lg:min-h-0">
				<UserTable
					ref="userTableRef"
					@paginate="onPagination"
					@sync-page="onSyncPage"
					@sort="onSort"
				/>
			</div>
		</AppLayoutPageContainer>

		<ModalUserDetail />
		<ModalUserForm @success="handleSuccessNotification" />
		<ModalDeleteUser @success="handleSuccessNotification" />
	</div>
</template>
