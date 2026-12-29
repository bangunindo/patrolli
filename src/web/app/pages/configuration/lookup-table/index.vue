<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import LookupTableTable from '@/components/configuration/lookup-table/Table.vue'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { onUnmounted } from 'vue'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const lookupTableStore = useLookupTableStore()

onUnmounted(() => {
	lookupTableStore.resetFilter()
	lookupTableStore.toggleLookupTableModalForm(false)
})
</script>

<template>
	<AppLayoutPageContainer>
		<AppLayoutPageHeader title="Lookup Tables">
			<template #actions>
				<UiButton @click="lookupTableStore.toggleLookupTableModalForm(true)">
					<UiIcon name="plus" size="16px" />
					<span>Create Lookup Table</span>
				</UiButton>
			</template>
		</AppLayoutPageHeader>

		<LookupTableTable />
	</AppLayoutPageContainer>
</template>
