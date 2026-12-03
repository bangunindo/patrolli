<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import EndpointTable from '@/components/configuration/endpoint/Table.vue'
import { useEndpointsStore } from '@/stores/endpoints.store'
import { onUnmounted } from 'vue'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const endpointsStore = useEndpointsStore()

onUnmounted(() => {
	endpointsStore.resetFilter()
	endpointsStore.currentEndpoint = null
})
</script>

<template>
	<AppLayoutPageContainer>
		<AppLayoutPageHeader title="Endpoints">
			<template #actions>
				<UiButton @click="endpointsStore.toggleEndpointModalForm(true)">
					<UiIcon name="plus" size="16px" />
					<span>Create Endpoint</span>
				</UiButton>
			</template>
		</AppLayoutPageHeader>

		<endpoint-table />
	</AppLayoutPageContainer>
</template>
