<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatSchedule } from '@/app/helpers/schedule.helper'
import { useItemsStore } from '@/stores/items.store'
import type { IClusterNodeSelect } from '@@/shared/types/cluster.type'
import type { IExecuteNowResult, IItem, IItems } from '@@/shared/types/item.type'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
	showModal: boolean
	item: IItem | IItems | null
	nodes?: IClusterNodeSelect[]
	clusterUrls?: string[]
}>()

const emit = defineEmits<{
	(e: 'dismiss'): void
	(e: 'executed', result: IExecuteNowResult): void
}>()

const itemsStore = useItemsStore()

const isModalShow = ref<boolean>(props.showModal)
const result = ref<IExecuteNowResult | null>(null)

const itemName = computed(
	() => props.item?.resolved_name || props.item?.name || props.item?.item_id || '-'
)

const hostLabel = computed(() => {
	if (!props.item) return '-'
	const hostName = 'host_name' in props.item ? props.item.host_name : undefined
	return hostName || props.item.host_id || '-'
})

const scheduleLabel = computed(() => {
	if (!props.item) return '-'
	const rawSchedule =
		props.item.resolved_schedule ?? ('schedule' in props.item ? props.item.schedule : undefined)
	return formatSchedule(rawSchedule)
})

const resolvedNodeLabel = computed(() => {
	const nodeId = result.value?.nodeId
	if (!nodeId) return '-'
	const matched = props.nodes?.find((node) => node.node_id === nodeId)
	return matched?.name ? `${matched.name} (${nodeId})` : nodeId
})

const OUTCOME_TONES = {
	emerald: {
		badgeClass:
			'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
		bannerClass:
			'bg-emerald-50/70 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-800/70 dark:text-emerald-100',
		iconClass: 'text-emerald-600 dark:text-emerald-400'
	},
	amber: {
		badgeClass:
			'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
		bannerClass:
			'bg-amber-50/70 border-amber-200 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800/70 dark:text-amber-100',
		iconClass: 'text-amber-600 dark:text-amber-400'
	},
	rose: {
		badgeClass:
			'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
		bannerClass:
			'bg-rose-50/70 border-rose-200 text-rose-900 dark:bg-rose-950/30 dark:border-rose-800/70 dark:text-rose-100',
		iconClass: 'text-rose-600 dark:text-rose-400'
	}
} as const

const outcomeMeta = computed(() => {
	switch (result.value?.outcome) {
		case 'scheduled':
			return {
				icon: 'check-circle-outline',
				badgeLabel: '202 Accepted',
				...OUTCOME_TONES.emerald
			}
		case 'already_running':
			return {
				icon: 'information-outline',
				badgeLabel: '409 Already Running',
				...OUTCOME_TONES.amber
			}
		case 'not_schedulable':
			return {
				icon: 'alert-outline',
				badgeLabel: '422 Not Schedulable',
				...OUTCOME_TONES.amber
			}
		case 'not_found':
			return {
				icon: 'alert-circle-outline',
				badgeLabel: '404 Not Found',
				...OUTCOME_TONES.rose
			}
		case 'unreachable':
			return {
				icon: 'alert-circle-outline',
				badgeLabel: '503 Unreachable',
				...OUTCOME_TONES.rose
			}
		default:
			return {
				icon: 'alert-circle-outline',
				badgeLabel: result.value?.statusCode ? `${result.value.statusCode} Error` : 'Error',
				...OUTCOME_TONES.rose
			}
	}
})

watch(
	() => props.showModal,
	(value) => {
		isModalShow.value = value
		if (value) {
			result.value = null
		}
	}
)

watch(
	() => props.item?.item_id,
	() => {
		result.value = null
	}
)

function onOpenChange(open: boolean) {
	if (!open && itemsStore.loading.execute) return
	isModalShow.value = open
	if (!open) {
		emit('dismiss')
	}
}

function preventDismissIfBusy(event: Event) {
	if (itemsStore.loading.execute) {
		event.preventDefault()
	}
}

function handleDismiss() {
	onOpenChange(false)
}

async function handleConfirm() {
	if (!props.item || itemsStore.loading.execute) return
	const outcome = await itemsStore.executeItemNow(props.item, props.clusterUrls)
	result.value = outcome
	if (outcome.outcome === 'scheduled') {
		emit('executed', outcome)
	}
}
</script>

<template>
	<UiDialog :open="isModalShow" @update:open="onOpenChange">
		<UiDialogContent
			class="z-[60] sm:max-w-md p-6 flex flex-col gap-4"
			overlay-class="z-[60]"
			@escape-key-down="preventDismissIfBusy"
			@pointer-down-outside="preventDismissIfBusy"
			@interact-outside="preventDismissIfBusy"
		>
			<UiDialogHeader>
				<div class="flex items-center gap-3">
					<div
						class="flex items-center justify-center p-2 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
					>
						<UiIcon name="play-circle-outline" size="20px" />
					</div>
					<UiDialogTitle class="text-lg font-semibold text-foreground">
						{{ result ? 'Execution Result' : 'Execute Item Now' }}
					</UiDialogTitle>
				</div>
			</UiDialogHeader>

			<div v-if="!result" class="flex flex-col gap-3 py-1 text-sm">
				<p class="text-muted-foreground">
					Trigger an immediate one-time collection for this item on the next scheduler
					tick. Existing item configuration and schedule will not be changed.
				</p>

				<div class="rounded-lg border border-border bg-muted/40 p-3 flex flex-col gap-2">
					<div class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-20 shrink-0">Item</span>
						<span class="text-foreground font-medium break-all flex-1">
							{{ itemName }}
						</span>
					</div>
					<div class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-20 shrink-0">Host</span>
						<span class="text-foreground break-all flex-1">{{ hostLabel }}</span>
					</div>
					<div class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-20 shrink-0">
							Schedule
						</span>
						<span class="text-foreground flex-1">{{ scheduleLabel }}</span>
					</div>
				</div>
			</div>

			<div v-else class="flex flex-col gap-3 py-1 text-sm">
				<div
					class="rounded-lg border p-3.5 flex items-start gap-3"
					:class="outcomeMeta.bannerClass"
				>
					<UiIcon
						:name="outcomeMeta.icon"
						size="20px"
						class="shrink-0 mt-0.5"
						:class="outcomeMeta.iconClass"
					/>
					<div class="flex flex-col gap-1.5 min-w-0 flex-1">
						<div class="flex items-center justify-between gap-2 flex-wrap">
							<span class="font-semibold">{{ result.title }}</span>
							<UiBadge
								variant="outline"
								class="text-xs font-medium"
								:class="outcomeMeta.badgeClass"
							>
								{{ outcomeMeta.badgeLabel }}
							</UiBadge>
						</div>
						<p class="text-xs opacity-90 leading-relaxed">
							{{ result.message }}
						</p>
					</div>
				</div>

				<div class="rounded-lg border border-border bg-muted/40 p-3 flex flex-col gap-2">
					<div class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-24 shrink-0">Item</span>
						<span class="text-foreground font-medium break-all flex-1">
							{{ itemName }}
						</span>
					</div>
					<div v-if="result.nodeId" class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-24 shrink-0">Node</span>
						<span class="text-foreground font-mono text-xs break-all flex-1 pt-0.5">
							{{ resolvedNodeLabel }}
						</span>
					</div>
					<div v-if="result.failedNodes !== undefined" class="flex items-start gap-2">
						<span class="text-muted-foreground font-medium w-24 shrink-0">
							Failed Nodes
						</span>
						<span class="text-foreground font-medium flex-1">
							{{ result.failedNodes }}
						</span>
					</div>
				</div>
			</div>

			<UiDialogFooter class="flex flex-row items-center justify-end gap-2 pt-3 border-t">
				<template v-if="!result">
					<UiButton
						variant="outline"
						size="sm"
						:disabled="itemsStore.loading.execute"
						@click="handleDismiss"
					>
						Cancel
					</UiButton>
					<UiButton
						size="sm"
						class="bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500 gap-1.5"
						:disabled="itemsStore.loading.execute"
						@click="handleConfirm"
					>
						<UiIcon
							v-if="itemsStore.loading.execute"
							name="loading"
							size="16px"
							class="animate-spin"
						/>
						<UiIcon v-else name="play" size="16px" />
						<span>{{
							itemsStore.loading.execute ? 'Executing...' : 'Execute Now'
						}}</span>
					</UiButton>
				</template>
				<template v-else>
					<UiButton variant="outline" size="sm" @click="handleDismiss"> Close </UiButton>
				</template>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
