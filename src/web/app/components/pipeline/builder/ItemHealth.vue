<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatUtcDate } from '@/app/helpers/date.helper'
import type { PipelineItemHealth } from '@/composables/usePipelineItemHealth'
import { STATE_META_MAP } from '@@/shared/constants/items.constant'

defineProps<{ health: PipelineItemHealth }>()
</script>

<template>
	<span
		class="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground whitespace-nowrap"
		data-testid="item-health"
	>
		<template v-if="health.snapshot">
			<span
				class="w-2 h-2 rounded-full shrink-0"
				:class="STATE_META_MAP[health.snapshot.state]?.dotClass ?? 'bg-slate-400'"
			/>
			<span class="font-medium text-foreground">
				{{ STATE_META_MAP[health.snapshot.state]?.label ?? health.snapshot.state }}
			</span>
			<span title="Last check">
				Last: {{ formatUtcDate(health.snapshot.last_attempt) }}
			</span>
		</template>
		<span
			v-else-if="health.status === 'pending'"
			class="h-2.5 w-28 rounded bg-muted animate-pulse"
			role="status"
			aria-label="Loading collection health"
		/>
		<template v-else-if="health.status === 'reconnecting'">
			<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
			Reconnecting
		</template>
		<template v-else-if="health.status === 'disconnected'">
			<span class="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
			Offline
		</template>
		<span v-else title="No collection health">-</span>
	</span>
</template>
