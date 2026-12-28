<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { storeToRefs } from 'pinia'

import LookupTableForm from '@/components/configuration/lookup-table/Form.vue'
import { useLookupTableStore } from '@/stores/lookup-tables.store'

const { lookupTableModalShow } = storeToRefs(useLookupTableStore())
</script>

<template>
	<UiDialog v-model:open="lookupTableModalShow">
		<UiDialogContent class="max-w-2xl max-h-[85vh] flex flex-col p-6">
			<LookupTableForm />
		</UiDialogContent>
	</UiDialog>
</template>
