<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { Badge as UiBadge } from '@/components/ui/badge'

defineProps<{ active: boolean }>()
</script>

<template>
	<UiBadge variant="outline" class="gap-1.5 px-1.5 py-0.5 text-[10px] font-normal shrink-0">
		<span
			class="w-1.5 h-1.5 rounded-full"
			:class="active ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'"
		/>
		{{ active ? 'Active' : 'Inactive' }}
	</UiBadge>
</template>
