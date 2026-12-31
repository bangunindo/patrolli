<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import AppInputText from '@/components/app/input/AppInputText.vue'
import ActiveBadge from '@/components/pipeline/builder/ActiveBadge.vue'
import ItemActionModals from '@/components/pipeline/builder/ItemActionModals.vue'
import ItemFilters from '@/components/pipeline/builder/ItemFilters.vue'
import ItemHealth from '@/components/pipeline/builder/ItemHealth.vue'
import VirtualRows from '@/components/pipeline/builder/VirtualRows.vue'
import { isItemActive } from '@/app/helpers/item.helper'
import { usePipelineItemFilter } from '@/composables/usePipelineItemFilter'
import { usePipelineItemHealth } from '@/composables/usePipelineItemHealth'

const store = usePipelineBuildStore()
const canEdit = computed(() => store.permissions.canEdit)

const itemFilter = usePipelineItemFilter()
const {
	search: searchQuery,
	healthLoading,
	filterKey,
	resetFilters,
	filteredItems,
	getItemName,
	getItemHostName
} = itemFilter
const { setVisibleItems, getItemHealth } = usePipelineItemHealth()
const selectedItemIds = ref<string[]>([])
const selectedIdSet = computed(() => new Set(selectedItemIds.value.map((id) => id.toLowerCase())))
const itemModals = ref<InstanceType<typeof ItemActionModals> | null>(null)

function extractItemIds(items: any[]): string[] {
	if (!Array.isArray(items)) return []
	return items
		.map((i: any) => {
			const id = typeof i === 'string' ? i : i?.item_id || i?.id
			return typeof id === 'string' ? id.trim() : ''
		})
		.filter((id): id is string => id.length > 0)
}

function getItemId(item: any): string {
	return String(item?.item_id || item?.id || '').trim()
}

function isItemChecked(item: any): boolean {
	return selectedIdSet.value.has(getItemId(item).toLowerCase())
}

// Populate pre-selected items when modal opens
watch(
	() => [store.edgeItemModal.isOpen, store.edgeItemModal.edgeId],
	([isOpen, edgeId]) => {
		if (isOpen && edgeId) {
			resetFilters()
			const edge = store.edges.find((e: any) => e.id === edgeId)
			const ids = extractItemIds(edge?.data?.selectedItemIds)
			selectedItemIds.value = ids
		}
	},
	{ immediate: true }
)

const checkedItems = computed(() => store.pipelineItems.filter(isItemChecked))

const isAllSelected = computed(() => {
	if (filteredItems.value.length === 0) return false
	return filteredItems.value.every((i) => isItemChecked(i))
})

function toggleSelectAll() {
	if (filteredItems.value.length === 0) return
	if (isAllSelected.value) {
		const currentIds = new Set(filteredItems.value.map((i) => getItemId(i).toLowerCase()))
		selectedItemIds.value = selectedItemIds.value.filter(
			(id) => !currentIds.has(id.toLowerCase())
		)
	} else {
		const set = new Set(selectedItemIds.value)
		filteredItems.value.forEach((i) => {
			const id = getItemId(i)
			if (id) set.add(id)
		})
		selectedItemIds.value = Array.from(set)
	}
}

function toggleItem(item: any) {
	if (!canEdit.value) return
	const itemId = getItemId(item)
	if (!itemId) return
	const lower = itemId.toLowerCase()
	const idx = selectedItemIds.value.findIndex((id) => id.toLowerCase() === lower)
	if (idx > -1) {
		selectedItemIds.value.splice(idx, 1)
	} else {
		selectedItemIds.value.push(itemId)
	}
}

function handleClose() {
	store.closeEdgeItemSelector()
}

function handleApply() {
	if (store.edgeItemModal.edgeId) {
		store.applyEdgeItems(store.edgeItemModal.edgeId, selectedItemIds.value)
	}
}
</script>

<template>
	<div
		v-if="store.edgeItemModal.isOpen"
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
	>
		<div
			class="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
			@click.stop
		>
			<!-- Header -->
			<div
				class="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800"
			>
				<div>
					<h3
						class="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2"
					>
						<svg
							width="18"
							height="18"
							viewBox="0 0 24 24"
							fill="none"
							stroke="#0284C7"
							stroke-width="2.5"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<polygon points="12 2 2 7 12 12 22 7 12 2" />
							<polyline points="2 17 12 22 22 17" />
							<polyline points="2 12 12 17 22 12" />
						</svg>
						{{ canEdit ? 'Select Items for Connection' : 'Items in Connection' }}
					</h3>
					<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
						{{
							canEdit
								? 'Choose items from selected pipeline hosts to process through this stream'
								: 'Checked items are processed through this stream'
						}}
					</p>
				</div>
				<UiButton
					variant="ghost"
					size="icon"
					class="h-8 w-8 text-muted-foreground hover:text-foreground"
					@click="handleClose"
				>
					<UiIcon name="close" size="16px" />
				</UiButton>
			</div>

			<!-- Search & Host Filter Toolbar -->
			<div
				class="px-6 py-3 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/30 flex flex-col gap-2"
			>
				<AppInputText
					v-model="searchQuery"
					placeholder="Search items by name..."
					pre-icon="magnify"
					variant="outline"
				/>

				<ItemFilters
					:filter="itemFilter"
					:show-hosts="(store.pipelineDetail?.host_ids?.length || 0) > 1"
				/>
			</div>

			<!-- Selection Stats Bar -->
			<div
				class="px-6 py-2 bg-slate-100/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
			>
				<div
					v-if="canEdit"
					class="flex items-center gap-2 cursor-pointer select-none group"
					@click="toggleSelectAll"
				>
					<UiCheckbox
						:checked="
							isAllSelected
								? true
								: selectedItemIds.length > 0
									? 'indeterminate'
									: false
						"
						class="pointer-events-none"
					/>
					<span
						class="font-medium text-slate-700 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-slate-100 transition-colors"
					>
						Select All ({{ filteredItems.length }} available)
					</span>
				</div>
				<span class="text-slate-500 dark:text-slate-400">
					<span class="font-bold text-sky-600 dark:text-sky-400">{{
						selectedItemIds.length
					}}</span>
					items selected
				</span>
			</div>

			<!-- Loading and Empty States -->
			<div
				v-if="store.loadingItems || filteredItems.length === 0"
				class="h-[380px] min-h-[180px] p-10 flex flex-col items-center justify-center text-center gap-2"
			>
				<span
					v-if="store.loadingItems || healthLoading"
					class="text-xs text-muted-foreground"
				>
					Loading pipeline items...
				</span>
				<template v-else>
					<span class="text-sm font-semibold text-slate-700 dark:text-slate-300">
						No items found
					</span>
					<span class="text-xs text-slate-400 max-w-sm">
						There are no items matching this criteria for the current pipeline hosts.
					</span>
				</template>
			</div>

			<!-- Item Rows -->
			<VirtualRows
				v-else
				:items="filteredItems"
				:item-height="52"
				:get-key="getItemId"
				:reset-key="filterKey"
				class="h-[380px] min-h-[180px]"
				@visible="setVisibleItems"
			>
				<template #default="{ item }">
					<div
						class="h-full flex items-center justify-between gap-3 px-6 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
						data-testid="edge-item-row"
						@click="itemModals?.openDetail(getItemId(item))"
					>
						<div class="flex items-center gap-3 min-w-0">
							<!-- The padding makes the checkbox easier to hit than the row around it. -->
							<div
								class="-m-2 p-2"
								:class="canEdit ? 'cursor-pointer' : 'cursor-default'"
								data-testid="edge-item-check"
								@click.stop="toggleItem(item)"
							>
								<UiCheckbox
									:checked="isItemChecked(item)"
									:disabled="!canEdit"
									:aria-label="`Select ${getItemName(item)}`"
								/>
							</div>
							<div class="flex flex-col min-w-0">
								<span
									class="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
								>
									{{ getItemName(item) }}
								</span>
								<span class="text-[11px] text-slate-400 truncate">
									Host: {{ getItemHostName(item) || '-' }}
								</span>
							</div>
						</div>

						<div class="flex flex-col items-end gap-1 shrink-0">
							<div class="flex items-center gap-1.5">
								<span
									v-if="item.type"
									class="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
								>
									{{ item.type }}
								</span>
								<ActiveBadge :active="isItemActive(item)" />
							</div>
							<ItemHealth :health="getItemHealth(item)" />
						</div>
					</div>
				</template>
			</VirtualRows>

			<!-- Footer -->
			<div
				class="px-6 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-950/40"
			>
				<UiButton variant="ghost" size="sm" @click="handleClose">
					{{ canEdit ? 'Cancel' : 'Close' }}
				</UiButton>

				<div class="flex items-center gap-2">
					<UiButton
						variant="outline"
						size="sm"
						:disabled="checkedItems.length === 0"
						title="Run the checked items once. The connection is not changed."
						@click="itemModals?.openBulkExecute(checkedItems)"
					>
						<UiIcon name="play" size="14px" />
						Execute Now ({{ checkedItems.length }})
					</UiButton>
					<UiButton v-if="canEdit" size="sm" @click="handleApply">
						Apply ({{ selectedItemIds.length }} Items)
					</UiButton>
				</div>
			</div>
		</div>
	</div>
	<ItemActionModals ref="itemModals" />
</template>
