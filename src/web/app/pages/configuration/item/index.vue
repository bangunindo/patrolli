<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatUtcDateTimeWithRelative } from '@/app/helpers/date.helper'
import AppLoading from '@/components/app/loading/AppLoading.vue'
import ConfigDrawer from '@/components/app/navigation/ConfigDrawer.vue'
import Stats from '@/components/configuration/items/stats/Stats.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import { useConfigurationStore } from '@/stores/configuration.store'
import { useItemsStore } from '@/stores/items.store'
import { storeToRefs } from 'pinia'
import { onUnmounted } from 'vue'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const itemsStore = useItemsStore()
const configurationStore = useConfigurationStore()

const { drawerShow } = storeToRefs(configurationStore)

onUnmounted(() => {
	itemsStore.resetFilter()
	itemsStore.currentItem = null
	configurationStore.drawerShow = false
})
</script>

<template>
	<div class="w-full flex flex-col xl:flex-row gap-4 items-start viewport-lock-fill">
		<AppLayoutPageContainer class="flex-1 min-w-0">
			<AppLayoutPageHeader title="Items">
				<template #actions>
					<UiButton @click="itemsStore.toggleItemsModalForm(true)">
						<UiIcon name="plus" size="16px" />
						<span>Create Item for Host</span>
					</UiButton>
				</template>
			</AppLayoutPageHeader>

			<items-table @toggle-drawer="drawerShow = true" />
		</AppLayoutPageContainer>

		<ConfigDrawer v-model="drawerShow" @close="itemsStore.currentItem = null">
			<template v-if="itemsStore.loading.form">
				<AppLoading container-height="32px" />
			</template>
			<Stats v-else :item="itemsStore.currentItem" />

			<template #footer>
				<div class="flex items-center gap-1.5 text-xs text-muted-foreground">
					<UiIcon name="refresh" size="14px" />
					<span>
						Last Update:
						<br />
						{{
							formatUtcDateTimeWithRelative(
								itemsStore.currentItem?.stats?.snapshot.last_attempt
							)
						}}
					</span>
				</div>
				<UiButton variant="outline" size="sm" @click="drawerShow = false"> Close </UiButton>
			</template>
		</ConfigDrawer>
	</div>
</template>
