<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getItemExecuteDisabledReason } from '@/app/helpers/item.helper'
import { Badge as UiBadge } from '@/components/ui/badge'
import { Button as UiButton } from '@/components/ui/button'
import {
	Dialog as UiDialog,
	DialogContent as UiDialogContent,
	DialogDescription as UiDialogDescription,
	DialogFooter as UiDialogFooter,
	DialogHeader as UiDialogHeader,
	DialogTitle as UiDialogTitle
} from '@/components/ui/dialog'
import UiIcon from '@/components/ui/icon/Icon.vue'
import VirtualRows from '@/components/pipeline/builder/VirtualRows.vue'
import { useItemsStore } from '@/stores/items.store'
import type { IExecuteNowResult, IItem, IItems } from '@@/shared/types/item.type'

type BulkItem = IItem | IItems

const props = defineProps<{
	showModal: boolean
	items: BulkItem[]
	clusterUrls?: string[]
}>()

const emit = defineEmits<{ (e: 'dismiss'): void }>()

const itemsStore = useItemsStore()

const phase = ref<'confirm' | 'running' | 'done'>('confirm')
const stopping = ref(false)
const results = ref(new Map<string, IExecuteNowResult>())
let runSeq = 0

const entries = computed(() =>
	props.items.map((item) => ({ item, skipReason: getItemExecuteDisabledReason(item) }))
)
const executableItems = computed(() =>
	entries.value.filter((entry) => !entry.skipReason).map((entry) => entry.item)
)
const skippedCount = computed(() => props.items.length - executableItems.value.length)
const scheduledCount = computed(
	() => Array.from(results.value.values()).filter((r) => r.outcome === 'scheduled').length
)
const failedCount = computed(() => results.value.size - scheduledCount.value)
const notSentCount = computed(() => executableItems.value.length - results.value.size)

const TONES = {
	success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
	warning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
	error: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
	muted: 'bg-muted text-muted-foreground'
}

const rows = computed(() =>
	entries.value.map(({ item, skipReason }) => {
		const name = item.name || item.resolved_name || item.item_id
		const host = ('host_name' in item && item.host_name) || item.host_id || '-'
		const base = { id: item.item_id, name, host }
		if (skipReason) return { ...base, label: 'Skipped', tone: TONES.warning, note: skipReason }

		const result = results.value.get(item.item_id)
		if (result) {
			const scheduled = result.outcome === 'scheduled'
			return {
				...base,
				label: scheduled ? 'Scheduled' : result.title,
				tone: scheduled
					? TONES.success
					: result.outcome === 'already_running'
						? TONES.warning
						: TONES.error,
				note: scheduled ? '' : result.message
			}
		}
		const label = { confirm: 'Ready', running: 'Waiting', done: 'Not sent' }[phase.value]
		return { ...base, label, tone: TONES.muted, note: '' }
	})
)

watch(
	() => props.showModal,
	(show) => {
		if (!show) return
		phase.value = 'confirm'
		stopping.value = false
		results.value = new Map()
	},
	{ immediate: true }
)

onBeforeUnmount(() => {
	runSeq++
})

async function run() {
	if (phase.value !== 'confirm' || executableItems.value.length === 0) return
	const seq = ++runSeq
	phase.value = 'running'
	await itemsStore.executeItemsNow(executableItems.value, props.clusterUrls, {
		shouldStop: () => stopping.value || seq !== runSeq,
		onResult: (item, result) => {
			results.value.set(item.item_id, result)
		}
	})
	if (seq === runSeq) phase.value = 'done'
}

function onOpenChange(open: boolean) {
	if (!open && phase.value !== 'running') emit('dismiss')
}

function preventDismissIfBusy(event: Event) {
	if (phase.value === 'running') event.preventDefault()
}
</script>

<template>
	<UiDialog :open="showModal" @update:open="onOpenChange">
		<UiDialogContent
			class="z-[60] sm:max-w-lg p-6 flex flex-col gap-4 max-h-[85vh]"
			overlay-class="z-[60]"
			@escape-key-down="preventDismissIfBusy"
			@pointer-down-outside="preventDismissIfBusy"
			@interact-outside="preventDismissIfBusy"
		>
			<UiDialogHeader>
				<UiDialogTitle class="text-lg font-semibold text-foreground">
					{{ phase === 'done' ? 'Execution Results' : 'Execute Items Now' }}
				</UiDialogTitle>
				<UiDialogDescription class="text-sm text-muted-foreground">
					<template v-if="phase === 'confirm'">
						{{ executableItems.length }} of {{ items.length }} selected items will be
						collected once on the next scheduler tick. Their configuration and schedule
						will not be changed.
					</template>
					<template v-else-if="phase === 'running'">
						Sent {{ results.size }} of {{ executableItems.length }} items...
					</template>
					<template v-else>
						{{ scheduledCount }} scheduled, {{ failedCount }} not scheduled,
						{{ skippedCount }} skipped<template v-if="notSentCount > 0"
							>, {{ notSentCount }} not sent</template
						>.
					</template>
				</UiDialogDescription>
			</UiDialogHeader>

			<VirtualRows
				:items="rows"
				:item-height="52"
				:get-key="(row) => row.id"
				class="h-[320px] rounded-md border border-border"
			>
				<template #default="{ item: row }">
					<div class="h-full flex items-center justify-between gap-3 px-3">
						<div class="flex flex-col min-w-0">
							<span class="text-xs font-medium text-foreground truncate">
								{{ row.name }}
							</span>
							<span
								class="text-[11px] text-muted-foreground truncate"
								:title="row.note || row.host"
							>
								{{ row.note || row.host }}
							</span>
						</div>
						<UiBadge
							variant="outline"
							class="border-transparent text-[10px] font-medium shrink-0"
							:class="row.tone"
						>
							{{ row.label }}
						</UiBadge>
					</div>
				</template>
			</VirtualRows>

			<UiDialogFooter class="flex flex-row items-center justify-end gap-2 pt-3 border-t">
				<template v-if="phase === 'confirm'">
					<UiButton variant="outline" size="sm" @click="emit('dismiss')">Cancel</UiButton>
					<UiButton
						size="sm"
						class="bg-emerald-600 hover:bg-emerald-700 text-white"
						:disabled="executableItems.length === 0"
						@click="run"
					>
						<UiIcon name="play" size="16px" />
						Execute Now ({{ executableItems.length }})
					</UiButton>
				</template>
				<UiButton
					v-else-if="phase === 'running'"
					variant="outline"
					size="sm"
					:disabled="stopping"
					@click="stopping = true"
				>
					{{ stopping ? 'Stopping...' : 'Stop' }}
				</UiButton>
				<UiButton v-else variant="outline" size="sm" @click="emit('dismiss')">
					Close
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
