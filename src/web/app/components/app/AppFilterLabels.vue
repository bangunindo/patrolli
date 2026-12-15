<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { cn } from '@/app/lib/utils'
import UiBadge from '@/components/ui/badge/Badge.vue'
import UiButton from '@/components/ui/button/Button.vue'
import UiIcon from '@/components/ui/icon/Icon.vue'
import UiInput from '@/components/ui/input/Input.vue'
import {
	Popover as UiPopover,
	PopoverContent as UiPopoverContent,
	PopoverTrigger as UiPopoverTrigger
} from '@/components/ui/popover'
import {
	Tooltip as UiTooltip,
	TooltipContent as UiTooltipContent,
	TooltipProvider as UiTooltipProvider,
	TooltipTrigger as UiTooltipTrigger
} from '@/components/ui/tooltip'
import { parsePrimitiveJsonObjectEntries } from '@/composables/useUrlFilterSync'
import { computed, ref, watch } from 'vue'

interface LabelRow {
	id: number
	key: string
	value: string
}

let nextRowId = 1

function createLabelRow(key = '', value = ''): LabelRow {
	return { id: nextRowId++, key, value }
}

const props = withDefaults(
	defineProps<{
		id?: string
		placeholder?: string
		clearable?: boolean
		disabled?: boolean
		showSelectedBadges?: boolean
	}>(),
	{
		placeholder: 'All Labels',
		clearable: true,
		disabled: false,
		showSelectedBadges: false
	}
)

const model = defineModel<string | undefined>()

const isOpen = ref(false)
const draftRows = ref<LabelRow[]>([])

function parseLabels(raw?: string): LabelRow[] {
	return parsePrimitiveJsonObjectEntries(raw).map(([key, value]) => createLabelRow(key, value))
}

const activePairs = computed<LabelRow[]>(() => parseLabels(model.value))
const hasValue = computed(() => activePairs.value.length > 0)
const firstPair = computed(() => activePairs.value[0])
const hiddenPairs = computed(() => activePairs.value.slice(1))

const duplicateKeys = computed<string[]>(() => {
	const counts = new Map<string, number>()
	for (const row of draftRows.value) {
		const key = row.key.trim()
		if (key) {
			counts.set(key, (counts.get(key) ?? 0) + 1)
		}
	}
	return Array.from(counts.entries())
		.filter(([, count]) => count > 1)
		.map(([key]) => key)
})

function syncDraftFromModel() {
	const parsed = parseLabels(model.value)
	draftRows.value = parsed.length > 0 ? parsed : [createLabelRow()]
}

watch(
	() => model.value,
	() => {
		if (!isOpen.value) {
			syncDraftFromModel()
		}
	},
	{ immediate: true }
)

watch(
	() => props.disabled,
	(disabled) => {
		if (disabled && isOpen.value) {
			isOpen.value = false
		}
	}
)

function handleOpenChange(open: boolean) {
	if (props.disabled && open) return
	isOpen.value = open
	if (open) {
		syncDraftFromModel()
	}
}

function addRow() {
	draftRows.value.push(createLabelRow())
}

function removeRow(index: number) {
	draftRows.value.splice(index, 1)
	if (draftRows.value.length === 0) {
		draftRows.value.push(createLabelRow())
	}
}

function applyLabels() {
	if (props.disabled) return
	const result: Record<string, string> = {}
	for (const row of draftRows.value) {
		const key = row.key.trim()
		if (key) {
			result[key] = row.value.trim()
		}
	}

	const keys = Object.keys(result)
	model.value = keys.length > 0 ? JSON.stringify(result) : undefined
	isOpen.value = false
}

function clearLabels() {
	if (props.disabled) return
	draftRows.value = [createLabelRow()]
	model.value = undefined
	isOpen.value = false
}

function removeLabel(keyToRemove: string) {
	if (props.disabled) return
	const next: Record<string, string> = {}
	const nextRows: LabelRow[] = []
	for (const pair of activePairs.value) {
		if (pair.key !== keyToRemove) {
			next[pair.key] = pair.value
			nextRows.push(createLabelRow(pair.key, pair.value))
		}
	}
	draftRows.value = nextRows.length > 0 ? nextRows : [createLabelRow()]
	model.value = Object.keys(next).length > 0 ? JSON.stringify(next) : undefined
}
</script>

<template>
	<div class="flex flex-col gap-1.5 w-full">
		<UiPopover :open="isOpen" @update:open="handleOpenChange">
			<div
				:class="
					cn(
						'flex h-9 w-full flex-nowrap items-center justify-between gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-within:outline-none focus-within:ring-1 focus-within:ring-ring',
						props.disabled && 'cursor-not-allowed opacity-50 pointer-events-none'
					)
				"
			>
				<UiPopoverTrigger as-child>
					<button
						:id="props.id"
						type="button"
						:disabled="props.disabled"
						class="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden text-left cursor-pointer focus:outline-none disabled:cursor-not-allowed"
					>
						<UiBadge
							v-if="hasValue && firstPair && !props.showSelectedBadges"
							variant="secondary"
							class="h-6 min-w-0 shrink gap-1 font-normal"
						>
							<span class="truncate">{{ firstPair.key }}: {{ firstPair.value }}</span>
						</UiBadge>

						<span v-else class="truncate text-muted-foreground">
							{{ props.placeholder }}
						</span>
					</button>
				</UiPopoverTrigger>

				<UiTooltipProvider
					v-if="hasValue && hiddenPairs.length > 0 && !props.showSelectedBadges"
					:delay-duration="200"
				>
					<UiTooltip>
						<UiTooltipTrigger as-child>
							<UiBadge
								variant="outline"
								class="h-6 shrink-0 whitespace-nowrap font-normal text-muted-foreground cursor-default"
							>
								+{{ hiddenPairs.length }} more
							</UiBadge>
						</UiTooltipTrigger>
						<UiTooltipContent side="top" class="max-w-64">
							<ul class="max-h-60 overflow-y-auto space-y-0.5 text-xs">
								<li v-for="pair in hiddenPairs" :key="pair.id" class="truncate">
									{{ pair.key }}: {{ pair.value }}
								</li>
							</ul>
						</UiTooltipContent>
					</UiTooltip>
				</UiTooltipProvider>

				<button
					v-if="props.clearable && hasValue && !props.disabled"
					type="button"
					aria-label="Clear labels"
					class="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus:outline-none"
					@click.stop="clearLabels"
				>
					<UiIcon name="close" size="14px" />
				</button>

				<UiIcon
					name="chevron-down"
					size="16px"
					:class="
						cn(
							'shrink-0 text-muted-foreground transition-transform duration-150 cursor-pointer',
							isOpen && 'rotate-180',
							props.disabled && 'cursor-not-allowed'
						)
					"
					@click="handleOpenChange(!isOpen)"
				/>
			</div>

			<UiPopoverContent align="start" class="w-80 p-3">
				<div class="flex flex-col gap-3">
					<div class="flex items-center justify-between border-b border-border pb-2">
						<span class="text-sm font-semibold text-foreground">Labels</span>
						<button
							v-if="props.clearable && hasValue && !props.disabled"
							type="button"
							class="text-xs font-medium text-primary hover:underline focus:outline-none"
							@click="clearLabels"
						>
							Clear
						</button>
					</div>

					<div class="flex flex-col gap-2 max-h-56 overflow-y-auto p-1 -m-1">
						<div
							v-for="(row, idx) in draftRows"
							:key="row.id"
							class="flex items-center gap-1.5"
						>
							<UiInput
								v-model="row.key"
								placeholder="Key"
								class="h-8 text-xs flex-1 min-w-0"
								@keydown.enter.prevent="applyLabels"
							/>
							<UiInput
								v-model="row.value"
								placeholder="Value"
								class="h-8 text-xs flex-1 min-w-0"
								@keydown.enter.prevent="applyLabels"
							/>
							<UiButton
								v-if="draftRows.length > 1 || row.key || row.value"
								type="button"
								variant="ghost"
								size="icon"
								class="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
								:aria-label="`Remove label row ${idx + 1}`"
								@click="removeRow(idx)"
							>
								<UiIcon name="close" size="14px" />
							</UiButton>
						</div>
					</div>

					<p
						v-if="duplicateKeys.length > 0"
						role="alert"
						class="text-xs text-amber-600 dark:text-amber-400"
					>
						Duplicate key{{ duplicateKeys.length > 1 ? 's' : '' }} ({{
							duplicateKeys.join(', ')
						}}): the last value will be used.
					</p>

					<div class="flex items-center justify-between pt-1 border-t border-border">
						<UiButton
							type="button"
							variant="ghost"
							size="sm"
							class="h-8 px-2 text-xs"
							@click="addRow"
						>
							<UiIcon name="plus" size="14px" />
							<span>Add label</span>
						</UiButton>

						<UiButton
							type="button"
							size="sm"
							class="h-8 px-3 text-xs"
							@click="applyLabels"
						>
							Apply
						</UiButton>
					</div>
				</div>
			</UiPopoverContent>
		</UiPopover>

		<div
			v-if="props.showSelectedBadges && hasValue"
			data-testid="labels-selected-badges"
			class="flex flex-wrap gap-1.5 pt-0.5"
		>
			<UiBadge
				v-for="pair in activePairs"
				:key="pair.key"
				variant="secondary"
				:class="cn('h-6 max-w-full gap-1 text-xs font-normal', !props.disabled && 'pr-1')"
			>
				<span class="truncate">{{ pair.key }}: {{ pair.value }}</span>
				<button
					v-if="!props.disabled"
					type="button"
					class="ml-0.5 shrink-0 rounded-sm p-0.5 hover:bg-muted-foreground/20 focus:outline-none"
					:aria-label="`Remove label ${pair.key}`"
					@click="removeLabel(pair.key)"
				>
					<UiIcon name="close" size="12px" />
				</button>
			</UiBadge>
		</div>
	</div>
</template>
