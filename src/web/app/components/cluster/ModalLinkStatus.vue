<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { useClusterStore } from '@/stores/cluster.store'
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'

const headerTable = [
	{ key: 'src_node_name', title: 'Node Name' },
	{ key: 'src_node_id', title: 'Source Node' },
	{ key: 'dst_node_name', title: 'Destination Name' },
	{ key: 'dst_address', title: 'Destination Address' },
	{ key: 'status', title: 'Connection Status' },
	{ key: 'peer_version', title: 'Connection Version' }
]

const props = defineProps<{
	showModal: boolean
	nodeId: string | null
}>()

const emit = defineEmits<{
	(e: 'update:showModal', value: boolean): void
}>()

const clusterStore = useClusterStore()

const { nodeLinks, selectedNodeId, loadingLinks, error } = storeToRefs(clusterStore)

const isModalShow = computed({
	get: () => props.showModal,
	set: (value: boolean) => emit('update:showModal', value)
})

watch(
	() => selectedNodeId.value,
	(newNodeId) => {
		if (newNodeId) clusterStore.fetchNodeLinks(selectedNodeId.value)
	},
	{ immediate: true }
)
</script>

<template>
	<UiDialog v-model:open="isModalShow">
		<UiDialogContent class="sm:max-w-4xl">
			<UiDialogHeader>
				<div class="flex flex-row gap-3 items-center">
					<div
						class="flex flex-row justify-center items-center p-2 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
					>
						<UiIcon name="server" size="20px" />
					</div>
					<div class="flex flex-col">
						<UiDialogTitle class="text-base font-semibold"
							>Node Connections</UiDialogTitle
						>
						<p class="text-xs text-muted-foreground">
							Connection status between nodes in this cluster
						</p>
					</div>
				</div>
			</UiDialogHeader>

			<div class="flex flex-col gap-3 min-h-0">
				<AppTable
					v-bind="{
						columns: headerTable,
						data: nodeLinks,
						loading: loadingLinks.table,
						empty: !loadingLinks.table && nodeLinks.length === 0,
						error: error
					}"
					:use-selection="false"
					:use-action="false"
				>
					<template #col.status="prop">
						<div class="flex flex-col gap-1 items-start">
							<span
								v-if="prop.data.status === 'ok'"
								class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#EAF7EF] text-[#32B062] dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200/50 dark:border-emerald-800/50"
							>
								Success
							</span>
							<span
								v-else-if="prop.data.status === 'version_skew'"
								class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FEF3C7] text-[#D97706] dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200/50 dark:border-amber-800/50"
							>
								Warning
							</span>
							<span
								v-else
								class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F8E8E9] text-[#B91A24] dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200/50 dark:border-rose-800/50"
							>
								Fail
							</span>
							<span
								v-if="prop.data.status !== 'ok'"
								class="text-xs text-muted-foreground"
							>
								{{ prop.data.reason }}
							</span>
						</div>
					</template>
				</AppTable>
			</div>
		</UiDialogContent>
	</UiDialog>
</template>
