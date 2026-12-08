<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import type { IRoleAssignedUser } from '@@/shared/types/role.type'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
	users: IRoleAssignedUser[]
	assignableUsers: IRoleAssignedUser[]
}>()

const emit = defineEmits<{
	'select-assign-user': [user: IRoleAssignedUser]
}>()

const searchQuery = ref('')
const assignSearchQuery = ref('')
const assignPopoverOpen = ref(false)
const currentPage = ref(1)
const pageSize = 6

const filteredUsers = computed(() => {
	const query = searchQuery.value.trim().toLowerCase()
	if (!query) return props.users
	return props.users.filter(
		(u) => u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query)
	)
})

const filteredAssignableUsers = computed(() => {
	const query = assignSearchQuery.value.trim().toLowerCase()
	if (!query) return props.assignableUsers
	return props.assignableUsers.filter(
		(u) => u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query)
	)
})

watch(
	() => [searchQuery.value, props.users.length],
	() => {
		currentPage.value = 1
	}
)

const totalPages = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / pageSize)))

const paginatedUsers = computed(() => {
	const start = (currentPage.value - 1) * pageSize
	return filteredUsers.value.slice(start, start + pageSize)
})

const getInitials = (name: string): string => {
	const parts = name.trim().split(/\s+/)
	if (parts.length >= 2) {
		return (parts[0][0] + parts[1][0]).toUpperCase()
	}
	return name.slice(0, 2).toUpperCase()
}

const handleSelectAssignUser = (user: IRoleAssignedUser) => {
	assignPopoverOpen.value = false
	assignSearchQuery.value = ''
	emit('select-assign-user', user)
}
</script>

<template>
	<div class="flex flex-col gap-4 flex-1 min-h-0">
		<div class="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
			<div class="relative flex-1 min-w-0">
				<UiIcon
					name="magnify"
					size="16px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="searchQuery"
					placeholder="Search assigned users"
					class="pl-9 h-9 text-sm rounded-lg"
				/>
			</div>

			<UiPopover v-model:open="assignPopoverOpen">
				<UiPopoverTrigger as-child>
					<UiButton size="sm" class="h-9 px-3.5 gap-1.5 shrink-0">
						<UiIcon name="plus" size="15px" />
						<span>Assign Users</span>
						<UiIcon name="chevron-down" size="14px" />
					</UiButton>
				</UiPopoverTrigger>

				<UiPopoverContent align="end" class="w-72 p-2.5">
					<div class="flex flex-col gap-2">
						<div class="relative">
							<UiIcon
								name="magnify"
								size="14px"
								class="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
							/>
							<UiInput
								v-model="assignSearchQuery"
								placeholder="Search users..."
								class="pl-8 h-8 text-xs"
							/>
						</div>

						<div class="max-h-56 overflow-y-auto flex flex-col gap-1">
							<button
								v-for="candidate in filteredAssignableUsers"
								:key="candidate.id"
								type="button"
								class="w-full rounded-lg px-2.5 py-2 text-left hover:bg-accent transition-colors flex items-center gap-2.5 cursor-pointer"
								@click="handleSelectAssignUser(candidate)"
							>
								<UiAvatar
									class="h-7 w-7 bg-primary text-primary-foreground shrink-0"
								>
									<UiAvatarFallback
										class="bg-primary text-primary-foreground text-[11px] font-semibold"
									>
										{{ getInitials(candidate.name) }}
									</UiAvatarFallback>
								</UiAvatar>
								<div class="flex flex-col min-w-0 flex-1">
									<span class="text-xs font-semibold text-foreground truncate">
										{{ candidate.name }}
									</span>
									<span class="text-[11px] text-muted-foreground truncate">
										{{ candidate.email }}
									</span>
								</div>
								<UiBadge
									v-if="candidate.currentRoleName"
									variant="secondary"
									class="text-[10px] px-1.5 py-0 shrink-0"
								>
									{{ candidate.currentRoleName }}
								</UiBadge>
							</button>

							<div
								v-if="filteredAssignableUsers.length === 0"
								class="py-4 text-center text-xs text-muted-foreground"
							>
								No users found.
							</div>
						</div>
					</div>
				</UiPopoverContent>
			</UiPopover>
		</div>

		<div class="text-xs text-muted-foreground shrink-0">
			{{ filteredUsers.length }} assigned
			{{ filteredUsers.length === 1 ? 'user' : 'users' }} · Showing {{ pageSize }} per page
		</div>

		<div class="flex-1 min-h-0 overflow-y-auto pr-0.5">
			<div v-if="paginatedUsers.length > 0" class="grid grid-cols-1 md:grid-cols-2 gap-3">
				<div
					v-for="user in paginatedUsers"
					:key="user.id"
					class="rounded-xl border border-border bg-card px-4 py-3 flex items-center gap-3"
				>
					<UiAvatar class="h-9 w-9 bg-primary text-primary-foreground shrink-0">
						<UiAvatarFallback
							class="bg-primary text-primary-foreground text-xs font-semibold"
						>
							{{ getInitials(user.name) }}
						</UiAvatarFallback>
					</UiAvatar>
					<div class="flex flex-col min-w-0">
						<span class="text-sm font-semibold text-foreground truncate">
							{{ user.name }}
						</span>
						<span class="text-xs text-muted-foreground truncate">
							{{ user.email }}
						</span>
					</div>
				</div>
			</div>

			<div v-else class="py-10 text-center text-sm text-muted-foreground">
				No assigned users match your search.
			</div>
		</div>

		<div v-if="totalPages > 1" class="flex justify-end shrink-0 pt-1">
			<UiPagination
				v-model:page="currentPage"
				:total="filteredUsers.length"
				:items-per-page="pageSize"
				:sibling-count="1"
				show-edges
			>
				<UiPaginationList v-slot="{ items }" class="flex items-center gap-1">
					<UiPaginationPrev class="h-7 w-7 p-0" />
					<template v-for="(item, idx) in items" :key="idx">
						<UiPaginationListItem
							v-if="item.type === 'page'"
							:value="item.value"
							as-child
						>
							<UiButton
								size="icon"
								:variant="item.value === currentPage ? 'default' : 'outline'"
								class="h-7 w-7 text-xs"
							>
								{{ item.value }}
							</UiButton>
						</UiPaginationListItem>
					</template>
					<UiPaginationNext class="h-7 w-7 p-0" />
				</UiPaginationList>
			</UiPagination>
		</div>
	</div>
</template>
