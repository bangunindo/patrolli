<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import type {
	CrudAction,
	IRoleCrudPermission,
	IRoleModulePermissions
} from '@@/shared/types/role.type'
import { computed, ref } from 'vue'

const props = defineProps<{
	permissions: IRoleModulePermissions
	editable: boolean
	isCreating?: boolean
}>()

const emit = defineEmits<{
	'toggle-crud': [payload: { id: string; action: CrudAction | 'all' }]
	'toggle-boolean': [payload: { id: string; enabled: boolean }]
	'toggle-menu': [payload: { id: string; visible: boolean }]
	delete: []
	clone: []
	edit: []
}>()

const searchQuery = ref('')

const crudActions: Array<{ key: CrudAction; label: string }> = [
	{ key: 'create', label: 'Create' },
	{ key: 'read', label: 'Read' },
	{ key: 'update', label: 'Update' },
	{ key: 'delete', label: 'Delete' }
]

const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase())

const filteredCrud = computed(() => {
	if (!normalizedQuery.value) return props.permissions.crud
	return props.permissions.crud.filter((item) =>
		item.resource.toLowerCase().includes(normalizedQuery.value)
	)
})

const filteredBooleans = computed(() => {
	if (!normalizedQuery.value) return props.permissions.booleans
	return props.permissions.booleans.filter((item) =>
		item.resource.toLowerCase().includes(normalizedQuery.value)
	)
})

const filteredMenuVisibility = computed(() => {
	if (!normalizedQuery.value) return props.permissions.menuVisibility
	return props.permissions.menuVisibility.filter((item) =>
		item.resource.toLowerCase().includes(normalizedQuery.value)
	)
})

const isAllChecked = (row: IRoleCrudPermission): boolean => {
	return row.create && row.read && row.update && row.delete
}

const getPillClasses = (active: boolean): string => {
	if (!props.editable) {
		return active
			? 'bg-primary/55 text-primary-foreground border-transparent cursor-default'
			: 'bg-muted text-muted-foreground border-transparent cursor-default'
	}
	return active
		? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90 cursor-pointer'
		: 'bg-background text-foreground border-border hover:bg-accent cursor-pointer'
}
</script>

<template>
	<div class="flex flex-col gap-4 flex-1 min-h-0">
		<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
			<div class="relative w-full sm:max-w-[280px]">
				<UiIcon
					name="magnify"
					size="16px"
					class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
				/>
				<UiInput
					v-model="searchQuery"
					placeholder="Search permissions"
					class="pl-9 h-9 text-sm rounded-lg"
				/>
			</div>

			<div v-if="!props.isCreating" class="flex items-center gap-2 shrink-0">
				<UiButton
					variant="destructive"
					size="sm"
					class="h-9 px-4"
					:disabled="props.editable"
					@click="emit('delete')"
				>
					Delete
				</UiButton>
				<UiButton
					size="sm"
					class="h-9 px-4"
					:disabled="props.editable"
					@click="emit('clone')"
				>
					Clone
				</UiButton>
				<UiButton
					size="sm"
					class="h-9 px-4"
					:disabled="props.editable"
					@click="emit('edit')"
				>
					Edit
				</UiButton>
			</div>
		</div>

		<div class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 pr-0.5">
			<div
				v-if="filteredCrud.length > 0"
				class="hidden md:flex items-center justify-between px-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
			>
				<span>Resource</span>
				<div class="flex items-center gap-2">
					<span class="w-[74px] text-center">All</span>
					<span class="w-[74px] text-center">Create</span>
					<span class="w-[74px] text-center">Read</span>
					<span class="w-[74px] text-center">Update</span>
					<span class="w-[74px] text-center">Delete</span>
				</div>
			</div>

			<div
				v-for="row in filteredCrud"
				:key="row.id"
				class="rounded-xl border border-border bg-card px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
			>
				<span class="text-sm font-semibold text-foreground">{{ row.resource }}</span>

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						:disabled="!props.editable"
						class="h-8 w-[74px] rounded-md border text-xs font-medium transition-colors"
						:class="getPillClasses(isAllChecked(row))"
						@click="emit('toggle-crud', { id: row.id, action: 'all' })"
					>
						All
					</button>
					<button
						v-for="action in crudActions"
						:key="action.key"
						type="button"
						:disabled="!props.editable"
						class="h-8 w-[74px] rounded-md border text-xs font-medium transition-colors"
						:class="getPillClasses(row[action.key])"
						@click="emit('toggle-crud', { id: row.id, action: action.key })"
					>
						{{ action.label }}
					</button>
				</div>
			</div>

			<div
				v-for="item in filteredBooleans"
				:key="item.id"
				class="rounded-xl border border-border bg-card px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
			>
				<span class="text-sm font-semibold text-foreground">{{ item.resource }}</span>

				<div class="flex items-center gap-2.5 md:w-[402px]">
					<span
						class="text-xs font-medium"
						:class="!item.enabled ? 'text-foreground' : 'text-muted-foreground'"
					>
						No
					</span>
					<UiSwitch
						:checked="item.enabled"
						:disabled="!props.editable"
						@update:checked="
							(val) => emit('toggle-boolean', { id: item.id, enabled: val })
						"
					/>
					<span
						class="text-xs font-medium"
						:class="item.enabled ? 'text-foreground' : 'text-muted-foreground'"
					>
						Yes
					</span>
				</div>
			</div>

			<template v-if="filteredMenuVisibility.length > 0">
				<div
					class="mt-1 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
				>
					Menu Visibility
				</div>

				<div
					v-for="menu in filteredMenuVisibility"
					:key="menu.id"
					class="rounded-xl border border-border bg-card px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
				>
					<span class="text-sm font-semibold text-foreground">{{ menu.resource }}</span>

					<div class="flex items-center gap-3 md:w-[402px]">
						<button
							type="button"
							:disabled="!props.editable"
							class="h-8 px-3.5 rounded-md border text-xs font-medium transition-colors"
							:class="
								menu.visible
									? props.editable
										? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90 cursor-pointer'
										: 'bg-primary/55 text-primary-foreground border-transparent cursor-default'
									: props.editable
										? 'bg-background text-foreground border-border hover:bg-accent cursor-pointer'
										: 'bg-muted/60 text-muted-foreground border-border cursor-default'
							"
							@click="emit('toggle-menu', { id: menu.id, visible: !menu.visible })"
						>
							{{ menu.visible ? 'Visible' : 'No access' }}
						</button>
						<span class="text-xs text-muted-foreground">
							{{ menu.visible ? 'Visible for this role' : 'Hidden for this role' }}
						</span>
					</div>
				</div>
			</template>

			<div
				v-if="
					filteredCrud.length === 0 &&
					filteredBooleans.length === 0 &&
					filteredMenuVisibility.length === 0
				"
				class="py-10 text-center text-sm text-muted-foreground"
			>
				No permissions match your search.
			</div>
		</div>
	</div>
</template>
