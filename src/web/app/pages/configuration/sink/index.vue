<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import SinkTable from '@/components/configuration/sinks/Table.vue'
import { useSinksStore } from '@/stores/sinks.store'
import { onUnmounted } from 'vue'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const sinksStore = useSinksStore()

onUnmounted(() => {
	sinksStore.resetFilter()
	sinksStore.currentSink = null
})
</script>

<template>
	<AppLayoutPageContainer>
		<AppLayoutPageHeader title="Sinks">
			<template #actions>
				<UiButton @click="sinksStore.toggleSinkModalForm(true)">
					<UiIcon name="plus" size="16px" />
					<span>Create Sink</span>
				</UiButton>
			</template>
		</AppLayoutPageHeader>

		<sink-table />
	</AppLayoutPageContainer>
</template>
