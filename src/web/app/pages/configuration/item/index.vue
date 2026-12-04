<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import appHelper from '@/app/helpers/app.helper'
import { formatUtcDateTimeWithRelative } from '@/app/helpers/date.helper'
import AppLoading from '@/components/app/loading/AppLoading.vue'
import ConfigDrawer from '@/components/app/navigation/ConfigDrawer.vue'
import ExecuteNowButton from '@/components/configuration/items/ExecuteNowButton.vue'
import ModalExecuteNow from '@/components/configuration/items/ModalExecuteNow.vue'
import Stats from '@/components/configuration/items/stats/Stats.vue'
import ItemsTable from '@/components/configuration/items/Table.vue'
import { useConfigurationStore } from '@/stores/configuration.store'
import { useItemsStore } from '@/stores/items.store'
import { storeToRefs } from 'pinia'
import { onUnmounted } from 'vue'
import { useRoute } from 'vue-router'

definePageMeta({
	layout: 'configuration',
	requiresAuth: true
})

const route = useRoute()
const itemsStore = useItemsStore()
const configurationStore = useConfigurationStore()

const { drawerShow } = storeToRefs(configurationStore)

const getClusterUrls = (): string[] | undefined =>
	appHelper.getClusterUrls(route.query.cluster as string)

async function onItemExecuted() {
	const urls = getClusterUrls()
	const refreshes: Promise<unknown>[] = [itemsStore.fetchItems(urls)]
	if (itemsStore.currentItem?.item_id) {
		const itemUrls = itemsStore.currentItem.cluster_url
			? [itemsStore.currentItem.cluster_url]
			: urls
		refreshes.push(itemsStore.fetchItemById(itemsStore.currentItem.item_id, itemUrls))
	}
	await Promise.allSettled(refreshes)
}

onUnmounted(() => {
	itemsStore.resetFilter()
	itemsStore.currentItem = null
	itemsStore.closeExecuteModal(true)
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

		<ConfigDrawer
			v-model="drawerShow"
			:close-on-escape="!itemsStore.executeModalShow"
			@close="itemsStore.currentItem = null"
		>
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
				<div class="flex items-center gap-2 shrink-0">
					<ExecuteNowButton
						:item="itemsStore.currentItem"
						:loading="itemsStore.loading.form"
						@execute="itemsStore.openExecuteModal($event)"
					/>
					<UiButton variant="outline" size="sm" @click="drawerShow = false">
						Close
					</UiButton>
				</div>
			</template>
		</ConfigDrawer>

		<ModalExecuteNow
			v-if="itemsStore.executeTargetItem"
			:show-modal="itemsStore.executeModalShow"
			:item="itemsStore.executeTargetItem"
			:nodes="itemsStore.selection.nodes"
			:cluster-urls="getClusterUrls()"
			@dismiss="itemsStore.closeExecuteModal()"
			@executed="onItemExecuted"
		/>
	</div>
</template>
