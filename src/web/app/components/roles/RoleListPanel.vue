<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import type { IRoleRecord, RoleType } from '@@/shared/types/role.type'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
	roles: IRoleRecord[]
	selectedRoleId: string | null
}>()

const emit = defineEmits<{
	select: [role: IRoleRecord]
	create: []
	clone: [role: IRoleRecord]
	delete: [role: IRoleRecord]
}>()

const searchQuery = ref('')
const roleTypeFilter = ref<'all' | RoleType>('all')
const currentPage = ref(1)
const pageSize = 6

const filteredRoles = computed(() => {
	const query = searchQuery.value.trim().toLowerCase()
	return props.roles.filter((role) => {
		const matchesType =
			roleTypeFilter.value === 'all' ? true : role.type === roleTypeFilter.value
		const matchesSearch = !query || role.name.toLowerCase().includes(query)
		return matchesType && matchesSearch
	})
})

watch([searchQuery, roleTypeFilter], () => {
	currentPage.value = 1
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRoles.value.length / pageSize)))

const paginatedRoles = computed(() => {
	const start = (currentPage.value - 1) * pageSize
	return filteredRoles.value.slice(start, start + pageSize)
})

const rangeStart = computed(() => {
	if (filteredRoles.value.length === 0) return 0
	return (currentPage.value - 1) * pageSize + 1
})

const rangeEnd = computed(() => {
	return Math.min(currentPage.value * pageSize, filteredRoles.value.length)
})

const filterLabel = computed(() => {
	if (roleTypeFilter.value === 'default') return 'Default'
	if (roleTypeFilter.value === 'custom') return 'Custom'
	return 'Filter'
})
</script>

<template>
	<div
		class="w-full lg:w-[340px] shrink-0 bg-card text-card-foreground border border-border rounded-xl p-5 shadow-xs flex flex-col gap-3.5 viewport-lock-card"
	>
		<div class="flex items-center justify-between gap-2 shrink-0">
			<h2 class="text-base font-semibold text-foreground tracking-tight">Role manager</h2>
			<UiButton size="sm" class="h-8 px-3 gap-1.5" @click="emit('create')">
				<UiIcon name="plus" size="14px" />
				<span>Create role</span>
			</UiButton>
		</div>

		<p class="text-xs text-muted-foreground -mt-1.5 shrink-0">
			Select a role to review access.
		</p>

		<div class="flex items-center gap-2 shrink-0">
			<div class="relative flex-1 min-w-0">
				<UiIcon
					name="magnify"
					size="16px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="searchQuery"
					placeholder="Search roles"
					class="pl-9 h-9 text-sm rounded-lg"
				/>
			</div>

			<UiDropdownMenu>
				<UiDropdownMenuTrigger as-child>
					<UiButton variant="outline" size="sm" class="h-9 px-3 gap-1.5 shrink-0">
						<UiIcon name="filter-outline" size="15px" />
						<span>{{ filterLabel }}</span>
						<UiIcon name="chevron-down" size="14px" class="text-muted-foreground" />
					</UiButton>
				</UiDropdownMenuTrigger>
				<UiDropdownMenuContent align="end" class="w-36 p-1">
					<UiDropdownMenuItem
						class="cursor-pointer text-sm justify-between"
						@click="roleTypeFilter = 'all'"
					>
						<span>All roles</span>
						<UiIcon v-if="roleTypeFilter === 'all'" name="check" size="14px" />
					</UiDropdownMenuItem>
					<UiDropdownMenuItem
						class="cursor-pointer text-sm justify-between"
						@click="roleTypeFilter = 'default'"
					>
						<span>Default</span>
						<UiIcon v-if="roleTypeFilter === 'default'" name="check" size="14px" />
					</UiDropdownMenuItem>
					<UiDropdownMenuItem
						class="cursor-pointer text-sm justify-between"
						@click="roleTypeFilter = 'custom'"
					>
						<span>Custom</span>
						<UiIcon v-if="roleTypeFilter === 'custom'" name="check" size="14px" />
					</UiDropdownMenuItem>
				</UiDropdownMenuContent>
			</UiDropdownMenu>
		</div>

		<UiSeparator class="shrink-0" />

		<div class="text-xs text-muted-foreground shrink-0">
			{{ paginatedRoles.length }} shown · {{ filteredRoles.length }} total roles
		</div>

		<div class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 pr-0.5">
			<div
				v-for="role in paginatedRoles"
				:key="role.id"
				role="button"
				tabindex="0"
				class="rounded-xl border px-3.5 py-3 transition-all flex items-center justify-between gap-2 cursor-pointer select-none"
				:class="
					role.id === props.selectedRoleId
						? 'bg-primary/10 border-primary shadow-xs'
						: 'bg-card border-border hover:border-muted-foreground/40'
				"
				@click="emit('select', role)"
				@keydown.enter="emit('select', role)"
			>
				<div class="flex flex-col gap-0.5 min-w-0">
					<span
						class="text-sm font-semibold truncate"
						:class="
							role.id === props.selectedRoleId ? 'text-primary' : 'text-foreground'
						"
					>
						{{ role.name }}
					</span>
					<span class="text-xs text-muted-foreground truncate">
						{{ role.usersCount }} {{ role.usersCount === 1 ? 'user' : 'users' }} ·
						{{ role.updatedShort }}
					</span>
				</div>

				<UiDropdownMenu>
					<UiDropdownMenuTrigger as-child>
						<UiButton
							variant="ghost"
							size="icon"
							class="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
							@click.stop
						>
							<UiIcon name="dots-vertical" size="16px" />
						</UiButton>
					</UiDropdownMenuTrigger>
					<UiDropdownMenuContent align="end" class="w-32 p-1">
						<UiDropdownMenuItem
							class="cursor-pointer text-sm"
							@click.stop="emit('clone', role)"
						>
							Clone
						</UiDropdownMenuItem>
						<UiDropdownMenuItem
							class="cursor-pointer text-sm text-destructive focus:text-destructive"
							@click.stop="emit('delete', role)"
						>
							Delete
						</UiDropdownMenuItem>
					</UiDropdownMenuContent>
				</UiDropdownMenu>
			</div>

			<div
				v-if="paginatedRoles.length === 0"
				class="py-8 text-center text-xs text-muted-foreground"
			>
				No roles match your search.
			</div>
		</div>

		<div
			class="pt-2 border-t border-border flex items-center justify-between gap-2 shrink-0 text-xs text-muted-foreground"
		>
			<span>{{ rangeStart }}–{{ rangeEnd }} of {{ filteredRoles.length }} roles</span>

			<UiPagination
				v-if="totalPages > 1"
				v-model:page="currentPage"
				:total="filteredRoles.length"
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
