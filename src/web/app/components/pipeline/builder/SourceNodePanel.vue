<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import HostModalDetail from '@/components/configuration/host/ModalDetail.vue'
import ActiveBadge from '@/components/pipeline/builder/ActiveBadge.vue'
import ItemActionModals from '@/components/pipeline/builder/ItemActionModals.vue'
import ItemFilters from '@/components/pipeline/builder/ItemFilters.vue'
import ItemHealth from '@/components/pipeline/builder/ItemHealth.vue'
import VirtualRows from '@/components/pipeline/builder/VirtualRows.vue'
import { isItemActive } from '@/app/helpers/item.helper'
import { Badge as UiBadge } from '@/components/ui/badge'
import { Button as UiButton } from '@/components/ui/button'
import { Checkbox as UiCheckbox } from '@/components/ui/checkbox'
import UiIcon from '@/components/ui/icon/Icon.vue'
import { STATUS_FILTER_OPTIONS, usePipelineItemFilter } from '@/composables/usePipelineItemFilter'
import { usePipelineItemHealth } from '@/composables/usePipelineItemHealth'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import type { IHost } from '@@/shared/types/host.type'

type Section = 'hosts' | 'items'

const store = usePipelineBuildStore()

const openSection = ref<Section | null>(null)

function toggleSection(section: Section) {
	openSection.value = openSection.value === section ? null : section
}

watch(openSection, (section) => {
	if (section) void store.ensurePipelineHostsLoaded()
})

const hostIds = computed(() => store.pipelineDetail?.host_ids || [])
const hostSearch = ref('')
const hostStatus = ref('')
const detailHost = ref<IHost | null>(null)

const filteredHosts = computed(() => {
	const query = hostSearch.value.trim().toLowerCase()
	return hostIds.value
		.map((id) => {
			const host = store.hostById.get(id) as IHost | undefined
			return { id, name: host?.name || id, host }
		})
		.filter(({ name, host }) => {
			if (query && !name.toLowerCase().includes(query)) return false
			if (!hostStatus.value) return true
			return host && (Number(host.adm_status) === 1) === (hostStatus.value === 'active')
		})
})

const itemFilter = usePipelineItemFilter()
const {
	search: itemSearch,
	healthLoading,
	activeFilterCount,
	filteredItems,
	filterKey: itemFilterKey,
	getItemName,
	getItemHostName
} = itemFilter
const { setVisibleItems, getItemHealth } = usePipelineItemHealth()

const itemModals = ref<InstanceType<typeof ItemActionModals> | null>(null)
const showItemFilters = ref(false)
const selecting = ref(false)
const selectedIds = ref(new Set<string>())

// Selected items stay selected while a filter hides them.
const selectedItems = computed(() =>
	store.pipelineItems.filter((item) => selectedIds.value.has(item.item_id))
)
const allFilteredSelected = computed(
	() =>
		filteredItems.value.length > 0 &&
		filteredItems.value.every((item) => selectedIds.value.has(item.item_id))
)

function setSelecting(value: boolean) {
	selecting.value = value
	selectedIds.value = new Set()
}

function toggleItem(itemId: string) {
	const next = new Set(selectedIds.value)
	if (!next.delete(itemId)) next.add(itemId)
	selectedIds.value = next
}

function toggleAllFiltered() {
	const next = new Set(selectedIds.value)
	const remove = allFilteredSelected.value
	for (const { item_id } of filteredItems.value) {
		if (remove) next.delete(item_id)
		else next.add(item_id)
	}
	selectedIds.value = next
}

function onItemClick(itemId: string) {
	if (selecting.value) toggleItem(itemId)
	else void itemModals.value?.openDetail(itemId)
}
</script>

<template>
	<!-- The minimum height keeps the open list usable on short screens, where the drawer scrolls. -->
	<div class="flex-1 min-h-[360px] flex flex-col gap-3">
		<section
			class="border border-border rounded-lg overflow-hidden flex flex-col"
			:class="openSection === 'hosts' ? 'flex-1 min-h-0' : 'shrink-0'"
			data-testid="source-hosts"
		>
			<UiButton
				variant="ghost"
				class="w-full px-3 py-2 h-auto shrink-0 rounded-none bg-muted/50 hover:bg-muted flex items-center justify-between text-xs font-semibold text-foreground"
				:aria-expanded="openSection === 'hosts'"
				@click="toggleSection('hosts')"
			>
				<span class="flex items-center gap-2">
					<UiIcon name="server-network" size="14px" class="text-sky-600" />
					Selected Hosts ({{ hostIds.length }})
				</span>
				<UiIcon
					:name="openSection === 'hosts' ? 'chevron-up' : 'chevron-down'"
					size="14px"
					class="text-muted-foreground"
				/>
			</UiButton>

			<div v-if="openSection === 'hosts'" class="flex-1 min-h-0 bg-card flex flex-col">
				<div class="p-3 flex flex-col gap-2 border-b border-border">
					<UiButton
						v-if="store.permissions.canManageHostsSinks"
						size="sm"
						:disabled="!store.pipelineDetail || store.loading.canvas"
						@click="store.openHostSelectorModal()"
					>
						Update Host List
					</UiButton>
					<div class="flex items-center gap-2">
						<div class="flex-1">
							<AppInputText
								v-model="hostSearch"
								pre-icon="magnify"
								placeholder="Search hosts by name..."
							/>
						</div>
						<div class="w-36 shrink-0">
							<AppInputAutocomplete
								v-model="hostStatus"
								:options="STATUS_FILTER_OPTIONS"
								placeholder="All Statuses"
								clearable
							/>
						</div>
					</div>
					<span
						v-if="store.loadingResources.pipelineHosts"
						class="text-[11px] text-muted-foreground"
					>
						Loading host names...
					</span>
				</div>

				<div
					v-if="filteredHosts.length === 0"
					class="text-xs text-muted-foreground text-center py-6 italic"
				>
					{{
						hostIds.length === 0
							? 'No hosts assigned to this pipeline yet.'
							: 'No hosts found.'
					}}
				</div>
				<VirtualRows
					v-else
					:items="filteredHosts"
					:item-height="40"
					:get-key="(row) => row.id"
					:reset-key="`${hostSearch}|${hostStatus}`"
					class="flex-1 min-h-0"
				>
					<template #default="{ item: row }">
						<div
							class="h-full px-3 flex items-center gap-2 transition-colors"
							:class="{ 'cursor-pointer hover:bg-accent/60': row.host }"
							data-testid="source-host-row"
							@click="row.host && (detailHost = row.host)"
						>
							<span class="flex-1 text-xs font-medium text-foreground truncate">
								{{ row.name }}
							</span>
							<ActiveBadge
								v-if="row.host"
								:active="Number(row.host.adm_status) === 1"
							/>
							<UiIcon
								v-if="row.host"
								name="chevron-right"
								size="14px"
								class="text-muted-foreground shrink-0"
							/>
						</div>
					</template>
				</VirtualRows>
			</div>
		</section>

		<section
			class="border border-border rounded-lg overflow-hidden flex flex-col"
			:class="openSection === 'items' ? 'flex-1 min-h-0' : 'shrink-0'"
			data-testid="source-items"
		>
			<UiButton
				variant="ghost"
				class="w-full px-3 py-2 h-auto shrink-0 rounded-none bg-muted/50 hover:bg-muted flex items-center justify-between text-xs font-semibold text-foreground"
				:aria-expanded="openSection === 'items'"
				@click="toggleSection('items')"
			>
				<span class="flex items-center gap-2">
					<UiIcon name="layers-outline" size="14px" class="text-sky-600" />
					Associated Items ({{ store.pipelineItems.length }})
				</span>
				<UiIcon
					:name="openSection === 'items' ? 'chevron-up' : 'chevron-down'"
					size="14px"
					class="text-muted-foreground"
				/>
			</UiButton>

			<div v-if="openSection === 'items'" class="flex-1 min-h-0 bg-card flex flex-col">
				<div class="p-3 flex flex-col gap-2 border-b border-border">
					<div class="flex items-center gap-2">
						<div class="flex-1">
							<AppInputText
								v-model="itemSearch"
								pre-icon="magnify"
								placeholder="Search items by name..."
							/>
						</div>
						<!-- Kept out of the way, as four filters leave little room for the list. -->
						<UiButton
							variant="outline"
							class="h-9 shrink-0 text-xs"
							:aria-expanded="showItemFilters"
							data-testid="toggle-item-filters"
							@click="showItemFilters = !showItemFilters"
						>
							Filters{{ activeFilterCount > 0 ? ` (${activeFilterCount})` : '' }}
							<UiIcon
								:name="showItemFilters ? 'chevron-up' : 'chevron-down'"
								size="14px"
							/>
						</UiButton>
					</div>
					<ItemFilters
						:filter="itemFilter"
						:show-hosts="hostIds.length > 1"
						:collapsed="!showItemFilters"
					/>

					<div class="flex items-center justify-between gap-2 min-h-7">
						<template v-if="selecting">
							<div class="flex items-center gap-1">
								<UiButton
									variant="outline"
									size="xs"
									:disabled="filteredItems.length === 0"
									@click="toggleAllFiltered"
								>
									{{ allFilteredSelected ? 'Deselect All' : 'Select All' }}
								</UiButton>
								<UiButton variant="ghost" size="xs" @click="setSelecting(false)">
									Cancel
								</UiButton>
							</div>
							<UiButton
								size="xs"
								class="bg-emerald-600 hover:bg-emerald-700 text-white"
								:disabled="selectedItems.length === 0"
								@click="itemModals?.openBulkExecute(selectedItems)"
							>
								<UiIcon name="play" size="14px" />
								Execute Now ({{ selectedItems.length }})
							</UiButton>
						</template>
						<template v-else>
							<span class="text-[11px] text-muted-foreground">
								{{ filteredItems.length }} of {{ store.pipelineItems.length }} items
							</span>
							<UiButton
								variant="outline"
								size="xs"
								:disabled="store.pipelineItems.length === 0"
								@click="setSelecting(true)"
							>
								Select
							</UiButton>
						</template>
					</div>
				</div>

				<div
					v-if="filteredItems.length === 0"
					class="text-xs text-muted-foreground text-center py-6 italic"
				>
					{{
						store.loadingItems || healthLoading
							? 'Loading items...'
							: 'No associated items found.'
					}}
				</div>
				<VirtualRows
					v-else
					:items="filteredItems"
					:item-height="48"
					:get-key="(item) => item.item_id"
					:reset-key="itemFilterKey"
					class="flex-1 min-h-0"
					@visible="setVisibleItems"
				>
					<template #default="{ item }">
						<div
							class="h-full px-3 flex items-center gap-2.5 cursor-pointer transition-colors hover:bg-accent/60"
							:class="{
								'bg-sky-50/80 dark:bg-sky-950/40': selectedIds.has(item.item_id)
							}"
							data-testid="source-item-row"
							@click="onItemClick(item.item_id)"
						>
							<UiCheckbox
								v-if="selecting"
								:model-value="selectedIds.has(item.item_id)"
								:aria-label="`Select ${getItemName(item)}`"
								@click.stop
								@update:model-value="toggleItem(item.item_id)"
							/>
							<div class="flex-1 flex flex-col gap-1 min-w-0">
								<div class="flex items-center gap-1.5">
									<span
										class="flex-1 text-xs font-medium text-foreground truncate"
									>
										{{ getItemName(item) }}
									</span>
									<UiBadge
										v-if="item.type"
										variant="secondary"
										class="px-1.5 py-0.5 text-[10px] font-normal shrink-0"
									>
										{{ item.type }}
									</UiBadge>
									<ActiveBadge :active="isItemActive(item)" />
								</div>
								<div class="flex items-center gap-2">
									<span class="flex-1 text-[10px] text-muted-foreground truncate">
										{{ getItemHostName(item) }}
									</span>
									<ItemHealth :health="getItemHealth(item)" />
								</div>
							</div>
						</div>
					</template>
				</VirtualRows>
			</div>
		</section>

		<HostModalDetail
			v-if="detailHost"
			:show-modal="true"
			:host="detailHost"
			@dismiss="detailHost = null"
		/>
		<ItemActionModals ref="itemModals" />
	</div>
</template>
