<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { formatUtcDate } from '@/app/helpers/date.helper'
import AppTableLabels from '@/components/app/AppTableLabels.vue'
import type { ILookupTable } from '@@/shared/types/lookup-table.type'

defineProps<{
	showModal: boolean
	lookupTable: ILookupTable | null
	showEdit?: boolean
}>()

const emit = defineEmits(['dismiss', 'edit'])
</script>

<template>
	<UiDialog :open="showModal" @update:open="(open: boolean) => !open && emit('dismiss')">
		<UiDialogContent class="max-w-lg p-6 max-h-[85vh] flex flex-col gap-4">
			<UiDialogHeader>
				<div class="flex items-center gap-3">
					<div
						class="flex items-center justify-center p-2 rounded-lg bg-sky-100 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400"
					>
						<UiIcon name="table-search" size="20px" />
					</div>
					<UiDialogTitle class="text-lg font-semibold text-foreground">
						Lookup Table Detail
					</UiDialogTitle>
				</div>
			</UiDialogHeader>

			<div
				v-if="lookupTable"
				class="flex flex-col gap-3 max-h-[calc(100vh-325px)] overflow-y-auto py-2 text-sm"
			>
				<div class="flex flex-row items-center">
					<div class="font-medium text-muted-foreground w-[140px] shrink-0">
						Lookup Table ID
					</div>
					<div class="text-foreground flex-1 break-all">
						: {{ lookupTable.lookup_table_id }}
					</div>
				</div>

				<div class="flex flex-row items-center">
					<div class="font-medium text-muted-foreground w-[140px] shrink-0">Name</div>
					<div class="text-foreground flex-1 break-all">: {{ lookupTable.name }}</div>
				</div>

				<div class="flex flex-row items-center">
					<div class="font-medium text-muted-foreground w-[140px] shrink-0">Status</div>
					<div class="flex items-center gap-2 flex-1">
						:
						<div
							class="w-2.5 h-2.5 rounded-full"
							:class="
								Number(lookupTable.adm_status) === 1
									? 'bg-emerald-500'
									: 'bg-destructive'
							"
						></div>
						<span>{{
							Number(lookupTable.adm_status) === 1 ? 'Active' : 'Inactive'
						}}</span>
					</div>
				</div>

				<div class="flex flex-row items-center">
					<div class="font-medium text-muted-foreground w-[140px] shrink-0">
						Last Updated
					</div>
					<div class="text-muted-foreground flex-1">
						: {{ formatUtcDate(lookupTable.last_updated) }}
					</div>
				</div>

				<div class="flex flex-row items-center">
					<div class="font-medium text-muted-foreground w-[140px] shrink-0">Labels</div>
					<AppTableLabels :labels="lookupTable.labels" :max-visible="Infinity" />
				</div>

				<div class="flex flex-col gap-1.5">
					<div class="font-medium text-muted-foreground">Source:</div>
					<div
						class="text-xs bg-muted p-3 rounded-lg max-h-60 shrink-0 overflow-auto whitespace-pre-wrap font-mono border"
					>
						{{ JSON.stringify(lookupTable.source, null, 2) }}
					</div>
				</div>

				<div class="flex flex-col gap-1.5">
					<div class="font-medium text-muted-foreground">Key:</div>
					<div
						class="text-xs bg-muted p-3 rounded-lg max-h-40 shrink-0 overflow-auto whitespace-pre-wrap font-mono border"
					>
						{{ JSON.stringify(lookupTable.key, null, 2) }}
					</div>
				</div>
			</div>

			<UiDialogFooter class="flex flex-row items-center justify-end gap-2 pt-3 border-t">
				<UiButton variant="outline" size="sm" @click="emit('dismiss')"> Close </UiButton>
				<UiButton
					v-if="showEdit"
					size="sm"
					class="gap-1.5"
					:disabled="!lookupTable"
					@click="emit('edit', lookupTable)"
				>
					<UiIcon name="pencil-outline" size="16px" />
					<span>Edit</span>
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
