<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { getItemExecuteDisabledReason } from '@/app/helpers/item.helper'
import {
	Tooltip as UiTooltip,
	TooltipContent as UiTooltipContent,
	TooltipProvider as UiTooltipProvider,
	TooltipTrigger as UiTooltipTrigger
} from '@/components/ui/tooltip'
import type { IItem, IItems } from '@@/shared/types/item.type'
import { computed } from 'vue'

const props = withDefaults(
	defineProps<{
		item?: IItem | IItems | null
		loading?: boolean
	}>(),
	{
		item: null,
		loading: false
	}
)

const emit = defineEmits<{
	(e: 'execute', item: IItem | IItems): void
}>()

const disabledReason = computed(() => getItemExecuteDisabledReason(props.item))

function handleClick() {
	if (!props.item || props.loading || disabledReason.value) return
	emit('execute', props.item)
}
</script>

<template>
	<UiTooltipProvider v-if="!props.loading && disabledReason" :delay-duration="200">
		<UiTooltip>
			<UiTooltipTrigger as-child>
				<span class="inline-flex">
					<UiButton
						size="sm"
						disabled
						class="bg-emerald-600 text-white opacity-50 cursor-not-allowed gap-1.5"
					>
						<UiIcon name="play" size="16px" />
						<span>Execute Now</span>
					</UiButton>
				</span>
			</UiTooltipTrigger>
			<UiTooltipContent side="top" class="max-w-60">
				{{ disabledReason }}
			</UiTooltipContent>
		</UiTooltip>
	</UiTooltipProvider>
	<UiButton
		v-else
		size="sm"
		class="bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500 gap-1.5"
		:disabled="props.loading || !props.item"
		@click="handleClick"
	>
		<UiIcon name="play" size="16px" />
		<span>Execute Now</span>
	</UiButton>
</template>
