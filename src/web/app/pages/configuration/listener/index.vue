<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import ListenerTable from '@/components/configuration/listener/Table.vue'
import { useListenerStore } from '@/stores/listeners.store'
import { onUnmounted } from 'vue'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const listenersStore = useListenerStore()

onUnmounted(() => {
	listenersStore.resetFilter()
	listenersStore.currentListener = null
})
</script>

<template>
	<AppLayoutPageContainer>
		<AppLayoutPageHeader title="Listener">
			<template #actions>
				<UiButton @click="listenersStore.toggleListenerModalForm(true)">
					<UiIcon name="plus" size="16px" />
					<span>Create Listener</span>
				</UiButton>
			</template>
		</AppLayoutPageHeader>

		<listener-table />
	</AppLayoutPageContainer>
</template>
