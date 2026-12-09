<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import SubNav from '@/components/app/navigation/SubNav.vue'
import ModalTable from '@/components/cluster/ModalTable.vue'
import { useClusterStore } from '@/stores/cluster.store'
import appConstant from '@@/shared/constants/app.constant'
import { computed } from 'vue'

const clusterStore = useClusterStore()

const menuList = computed(() => {
	return appConstant.menuNavConfiguration
})

const onClusterClick = () => {
	clusterStore.toggleModalForm(true)
}
</script>

<template>
	<SubNav :items="menuList">
		<template #actions>
			<UiDropdownMenu>
				<UiDropdownMenuTrigger as-child>
					<UiButton
						variant="outline"
						size="icon"
						class="!h-9 !w-9 !rounded-[10px] !border-border !bg-card !text-muted-foreground hover:!border-slate-400 hover:!text-foreground shadow-xs"
					>
						<UiIcon name="menu" size="18px" />
					</UiButton>
				</UiDropdownMenuTrigger>

				<UiDropdownMenuContent align="end" class="w-48 p-1">
					<UiDropdownMenuItem class="cursor-pointer" @click="onClusterClick">
						<span>Cluster Monitoring</span>
					</UiDropdownMenuItem>
				</UiDropdownMenuContent>
			</UiDropdownMenu>
		</template>

		<template #extra>
			<ModalTable />
		</template>
	</SubNav>
</template>
