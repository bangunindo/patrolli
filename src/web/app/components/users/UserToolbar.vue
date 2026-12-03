<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { useUsersStore } from '@/stores/users.store'
import { computed } from 'vue'

const emit = defineEmits<{
	reset: []
}>()

const usersStore = useUsersStore()

const hasActiveFilter = computed(() => Boolean(usersStore.filter.username?.trim()))

function resetFilter() {
	emit('reset')
}
</script>

<template>
	<div class="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 w-full">
		<div class="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[260px]">
			<UiIcon
				name="magnify"
				size="18px"
				class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
			/>
			<UiInput
				v-model="usersStore.filter.username"
				placeholder="Search by username..."
				class="pl-9 h-9 border-[#D8D9DB] dark:border-border rounded-md shadow-xs text-sm"
			/>
		</div>

		<UiButton
			v-if="hasActiveFilter"
			variant="ghost"
			size="sm"
			class="h-9 px-3 shrink-0 text-muted-foreground hover:text-foreground self-start sm:self-auto"
			@click="resetFilter"
		>
			<UiIcon name="close" size="16px" />
			<span>Reset</span>
		</UiButton>
	</div>
</template>
