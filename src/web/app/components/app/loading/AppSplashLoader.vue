<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { useBranding } from '@/composables/useBranding'
import { computed } from 'vue'

const props = withDefaults(
	defineProps<{
		title?: string
		subtitle?: string
	}>(),
	{
		title: undefined,
		subtitle: 'Loading application...'
	}
)

const { productName, logoLightUrl, logoDarkUrl } = useBranding()
const displayTitle = computed(() => props.title || productName.value)
</script>

<template>
	<div
		class="fixed inset-0 flex flex-col items-center justify-center bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 z-50 select-none"
	>
		<div class="flex flex-col items-center gap-4">
			<!-- Branded Spinner -->
			<div
				class="w-10 h-10 border-4 border-slate-200 dark:border-slate-800 border-t-sky-500 dark:border-t-sky-400 rounded-full animate-spin"
			/>
			<div class="flex flex-col items-center gap-2 text-center">
				<img
					:src="logoLightUrl"
					:alt="displayTitle"
					class="h-5 w-auto max-w-[160px] object-contain block dark:hidden"
				/>
				<img
					:src="logoDarkUrl"
					:alt="displayTitle"
					class="h-5 w-auto max-w-[160px] object-contain hidden dark:block"
				/>
				<span class="text-xs text-slate-400 font-medium">
					{{ subtitle }}
				</span>
			</div>
		</div>
	</div>
</template>
