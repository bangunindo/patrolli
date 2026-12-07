<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
	<div
		role="alert"
		class="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
	>
		<UiIcon
			name="alert-outline"
			size="16px"
			class="shrink-0 text-amber-600 dark:text-amber-400"
		/>
		<span class="leading-snug">
			<strong class="font-semibold">Cloning configuration:</strong>
			Secret credentials are not carried over and must be re-entered.
		</span>
	</div>
</template>
