<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { storeToRefs } from 'pinia'

import LookupTableForm from '@/components/configuration/lookup-table/Form.vue'
import { useLookupTableStore } from '@/stores/lookup-tables.store'

const lookupTableStore = useLookupTableStore()
const { loading, lookupTableModalShow } = storeToRefs(lookupTableStore)

const preventDismissWhileSaving = (event: Event) => {
	if (loading.value.form) event.preventDefault()
}
</script>

<template>
	<UiDialog
		:open="lookupTableModalShow"
		@update:open="
			(open: boolean) =>
				!open && !loading.form && lookupTableStore.toggleLookupTableModalForm(false)
		"
	>
		<UiDialogContent
			class="max-w-2xl max-h-[85vh] flex flex-col p-6"
			@escape-key-down="preventDismissWhileSaving"
			@pointer-down-outside="preventDismissWhileSaving"
			@interact-outside="preventDismissWhileSaving"
		>
			<LookupTableForm />
		</UiDialogContent>
	</UiDialog>
</template>
