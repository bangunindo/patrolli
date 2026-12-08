<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import SubNav from '@/components/app/navigation/SubNav.vue'
import appConstant from '@@/shared/constants/app.constant'
</script>

<template>
	<div class="user-management-layout-wrapper w-full">
		<NuxtLayout name="default">
			<div class="user-management-layout viewport-lock-page w-full">
				<div
					class="user-management-nav-sticky sticky top-0 z-30 shrink-0 bg-[#F8FAFC]/90 dark:bg-background/90 backdrop-blur-sm py-3 transition-all"
				>
					<SubNav :items="appConstant.menuNavUserManagement" />
				</div>
				<div
					class="viewport-lock-body px-4 md:px-6 pb-6 flex gap-4 w-full items-start min-w-0"
				>
					<slot />
				</div>
			</div>
		</NuxtLayout>
	</div>
</template>
