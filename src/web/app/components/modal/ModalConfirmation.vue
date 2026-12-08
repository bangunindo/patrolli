<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { useConfirm } from '@/composables/useConfirm'
import type { ConfirmBadgeTone, ConfirmButtonVariant } from '@@/shared/types/confirm.type'
import { computed } from 'vue'

const { confirmState, handleConfirm, handleSecondary, handleCancel } = useConfirm()

const BADGE_TONE_CLASSES: Record<ConfirmBadgeTone, string> = {
	info: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
	destructive: 'bg-destructive/10 text-destructive',
	warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400',
	neutral: 'bg-muted text-muted-foreground'
}

const BUTTON_VARIANT_MAP: Record<
	ConfirmButtonVariant,
	{ variant: 'default' | 'destructive' | 'outline'; className?: string }
> = {
	default: { variant: 'default' },
	destructive: { variant: 'destructive' },
	outline: { variant: 'outline' },
	'destructive-outline': {
		variant: 'outline',
		className:
			'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive'
	}
}

const options = computed(() => confirmState.options)

const descriptionLines = computed(() => {
	if (typeof options.value?.description !== 'string') return []
	return options.value.description
		.split(/\n+/)
		.map((line) => line.trim())
		.filter(Boolean)
})

const badgeClass = computed(() => {
	const tone = options.value?.badgeTone ?? 'info'
	return BADGE_TONE_CLASSES[tone]
})

const confirmButtonStyle = computed(
	() => BUTTON_VARIANT_MAP[options.value?.confirmVariant ?? 'default']
)

const secondaryButtonStyle = computed(
	() => BUTTON_VARIANT_MAP[options.value?.secondaryVariant ?? 'destructive-outline']
)

const confirmLabel = computed(() => {
	if (
		confirmState.loading &&
		confirmState.activeAction === 'confirm' &&
		options.value?.confirmLoadingText
	) {
		return options.value.confirmLoadingText
	}
	return options.value?.confirmText || 'Confirm'
})

const onOpenChange = (val: boolean) => {
	if (!val && !confirmState.loading) {
		handleCancel()
	}
}

const preventDismissWhileLoading = (event: Event) => {
	if (confirmState.loading) {
		event.preventDefault()
	}
}
</script>

<template>
	<UiDialog :open="confirmState.open" @update:open="onOpenChange">
		<UiDialogContent
			v-if="options"
			class="max-w-[460px] p-6 gap-4 rounded-2xl"
			@escape-key-down="preventDismissWhileLoading"
			@pointer-down-outside="preventDismissWhileLoading"
			@interact-outside="preventDismissWhileLoading"
		>
			<UiDialogHeader class="space-y-0 gap-1.5 text-left">
				<UiDialogTitle class="text-lg font-semibold leading-snug text-foreground">
					{{ options.title }}
				</UiDialogTitle>

				<div v-if="options.badge" class="flex">
					<span
						class="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium"
						:class="badgeClass"
					>
						{{ options.badge }}
					</span>
				</div>

				<UiDialogDescription
					v-if="options.description"
					class="text-sm text-muted-foreground leading-relaxed pt-1.5"
				>
					<template v-if="typeof options.description === 'string'">
						<span v-if="descriptionLines.length === 1">{{ descriptionLines[0] }}</span>
						<span v-else class="flex flex-col gap-1">
							<span v-for="(line, idx) in descriptionLines" :key="idx">{{
								line
							}}</span>
						</span>
					</template>
					<template v-else>
						<template v-for="(seg, idx) in options.description" :key="idx">
							<strong v-if="seg.strong" class="font-semibold text-foreground">{{
								seg.text
							}}</strong>
							<template v-else>{{ seg.text }}</template>
						</template>
					</template>
				</UiDialogDescription>
			</UiDialogHeader>

			<UiDialogFooter class="flex items-center justify-end gap-2 pt-2">
				<UiButton variant="outline" :disabled="confirmState.loading" @click="handleCancel">
					{{ options.cancelText || 'Cancel' }}
				</UiButton>

				<UiButton
					v-if="options.secondaryText"
					:variant="secondaryButtonStyle.variant"
					:class="secondaryButtonStyle.className"
					:disabled="confirmState.loading"
					@click="handleSecondary"
				>
					<UiIcon
						v-if="confirmState.loading && confirmState.activeAction === 'secondary'"
						name="loading"
						class="w-4 h-4 mr-1.5 animate-spin"
					/>
					{{ options.secondaryText }}
				</UiButton>

				<UiButton
					:variant="confirmButtonStyle.variant"
					:class="confirmButtonStyle.className"
					:disabled="confirmState.loading"
					@click="handleConfirm"
				>
					<UiIcon
						v-if="confirmState.loading && confirmState.activeAction === 'confirm'"
						name="loading"
						class="w-4 h-4 mr-1.5 animate-spin"
					/>
					{{ confirmLabel }}
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
