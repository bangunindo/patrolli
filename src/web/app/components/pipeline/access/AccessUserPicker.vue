<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import usersApi from '@/app/api/users.api'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import type { IPipelineAccessUser } from '@@/shared/types/pipeline-access.type'

const SEARCH_LIMIT = 20

const props = defineProps<{
	clusterUrl?: string
	/** Users who cannot be picked. */
	excludeIds: Set<string>
	/** Picking a user replaces the previous one. */
	single?: boolean
	disabled?: boolean
}>()

const selected = defineModel<IPipelineAccessUser[]>({ required: true })

const loading = ref(false)
const results = ref<IPipelineAccessUser[]>([])
// Keeps picked users resolvable after the search results change.
const userCache = new Map<string, IPipelineAccessUser>()
let searchToken = 0

const options = computed(() =>
	results.value
		.filter((u) => !props.excludeIds.has(u.user_id))
		.map((u) => ({
			...u,
			label: u.display_name || u.username,
			subLabel: [u.display_name && u.username, u.email].filter(Boolean).join(' · ')
		}))
)

const selectedIds = computed<string[]>({
	get: () => selected.value.map((u) => u.user_id),
	set: (ids) => {
		selected.value = (props.single ? ids.slice(-1) : ids)
			.map((id) => userCache.get(id))
			.filter((u): u is IPipelineAccessUser => !!u)
	}
})

async function runSearch(query = '') {
	const token = ++searchToken
	loading.value = true
	try {
		const res = await usersApi.getUsers(
			{
				username: query.trim() || undefined,
				limit: SEARCH_LIMIT,
				order_by: 'username',
				order_dir: 'asc'
			},
			props.clusterUrl ? [props.clusterUrl] : undefined
		)
		if (token !== searchToken) return
		results.value = (res?.data?.users ?? [])
			.filter((u: any) => u.adm_status === 1)
			.map((u: any) => ({
				user_id: u.user_id,
				username: u.username,
				display_name: u.display_name ?? null,
				email: u.email ?? null
			}))
		for (const user of results.value) userCache.set(user.user_id, user)
	} catch {
		if (token === searchToken) results.value = []
	} finally {
		if (token === searchToken) loading.value = false
	}
}

// The autocomplete only emits `search` after typing, so load the first page here.
onMounted(() => runSearch())
</script>

<template>
	<div class="flex-1 min-w-0" data-testid="access-user-picker">
		<AppInputAutocomplete
			v-model="selectedIds"
			:options="options"
			label-key="label"
			value-key="user_id"
			sub-label-key="subLabel"
			:placeholder="single ? 'Search new owner by username...' : 'Search by username...'"
			empty-text="No users found matching filter"
			pre-icon="magnify"
			cache-key="pipeline-access-users"
			multiple
			remote
			:loading="loading"
			:disabled="disabled"
			@search="runSearch"
		/>
	</div>
</template>
