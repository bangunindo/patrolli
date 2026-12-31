<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import ItemModalDetail from '@/components/configuration/items/ModalDetail.vue'
import ModalBulkExecuteNow from '@/components/configuration/items/ModalBulkExecuteNow.vue'
import ModalExecuteNow from '@/components/configuration/items/ModalExecuteNow.vue'
import { useItemsStore } from '@/stores/items.store'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import type { IItem, IItems } from '@@/shared/types/item.type'

const store = usePipelineBuildStore()
const itemsStore = useItemsStore()

const clusterUrls = computed(() => (store.clusterUrl ? [store.clusterUrl] : undefined))

const detailOpen = ref(false)
const detailItem = ref<IItem | null>(null)
let detailSeq = 0

const executeTarget = ref<IItem | IItems | null>(null)
const executeOpen = ref(false)

const bulkItems = ref<Array<IItem | IItems>>([])
const bulkOpen = ref(false)

async function openDetail(itemId: string) {
	const seq = ++detailSeq
	detailItem.value = null
	detailOpen.value = true
	const item = await itemsStore.fetchItemById(itemId, clusterUrls.value)
	if (seq !== detailSeq) return
	// The request already reported why it failed.
	if (!item) detailOpen.value = false
	else detailItem.value = item
}

function closeDetail() {
	detailSeq++
	detailOpen.value = false
	itemsStore.currentItem = null
}

function openExecute(item: IItem | IItems) {
	executeTarget.value = item
	executeOpen.value = true
}

function openBulkExecute(items: Array<IItem | IItems>) {
	if (items.length === 0) return
	bulkItems.value = [...items]
	bulkOpen.value = true
}

onBeforeUnmount(() => {
	detailSeq++
})

defineExpose({ openDetail, openBulkExecute })
</script>

<template>
	<ItemModalDetail
		v-if="detailOpen"
		:show-modal="detailOpen"
		:item="detailItem"
		:prevent-close="executeOpen"
		@dismiss="closeDetail"
		@execute="openExecute"
	/>
	<ModalExecuteNow
		v-if="executeTarget"
		:show-modal="executeOpen"
		:item="executeTarget"
		:cluster-urls="clusterUrls"
		@dismiss="executeOpen = false"
	/>
	<ModalBulkExecuteNow
		v-if="bulkOpen"
		:show-modal="bulkOpen"
		:items="bulkItems"
		:cluster-urls="clusterUrls"
		@dismiss="bulkOpen = false"
	/>
</template>
