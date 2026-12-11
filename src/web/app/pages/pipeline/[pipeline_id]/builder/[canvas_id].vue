<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import appHelper from '@/app/helpers/app.helper'
import {
	getClusterListSignature,
	isPipelineBuilderPath,
	normalizeClusterParam,
	resolvePipelineBuilderCluster
} from '@/app/helpers/cluster.helper'
import CanvasTopNav from '@/components/pipeline/builder/CanvasTopNav.vue'
import BuilderCanvas from '@/components/pipeline/builder/BuilderCanvas.vue'
import NodeConfigDrawer from '@/components/pipeline/builder/NodeConfigDrawer.vue'
import ProcessorGroupDrawer from '@/components/pipeline/builder/ProcessorGroupDrawer.vue'
import PreviewDataModal from '@/components/pipeline/builder/modals/PreviewDataModal.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useAppStore } from '@/stores/app.store'
import { useAuthStore } from '@/stores/auth.store'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'

definePageMeta({
	layout: 'default',
	requiresAuth: true
})

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const authStore = useAuthStore()
const store = usePipelineBuildStore()
const { confirm, confirmState, closeConfirm } = useConfirm()

const isNavigatingAway = ref(false)

async function promptUnsavedLeave(options: { targetRoute?: string; reload?: boolean }) {
	if (confirmState.open) return

	const result = await confirm({
		title: 'Unsaved Changes',
		badge: 'Unsaved',
		badgeTone: 'warning',
		description:
			'You have unsaved changes in this pipeline builder. Would you like to save your changes before leaving?',
		cancelText: 'Cancel',
		secondaryText: 'Discard & Leave',
		secondaryVariant: 'destructive-outline',
		confirmText: 'Save & Leave',
		confirmLoadingText: 'Saving...',
		onConfirm: async () => await store.saveGraph()
	})

	if (result === 'confirm' || result === 'secondary') {
		isNavigatingAway.value = true
		if (result === 'secondary') {
			store.isDirty = false
		}
		if (options.reload) {
			if (import.meta.client) {
				window.location.reload()
			}
			return
		}
		if (options.targetRoute) {
			router.push(options.targetRoute)
		}
	}
}

function handleBeforeUnload(e: BeforeUnloadEvent) {
	if (store.isDirty) {
		e.preventDefault()
		e.returnValue = ''
		return ''
	}
}

function handleKeyDown(e: KeyboardEvent) {
	const isReloadShortcut =
		e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R'))

	if (isReloadShortcut && store.isDirty) {
		e.preventDefault()
		void promptUnsavedLeave({ reload: true })
	}
}

onBeforeRouteLeave((to, _from, next) => {
	if (store.isDirty && !isNavigatingAway.value) {
		void promptUnsavedLeave({ targetRoute: to.fullPath })
		next(false)
		return
	}
	next()
})

let isUnmounted = false
let syncSeq = 0
let lastLoadedKey: string | null = null

async function syncBuilderFromRoute() {
	if (isUnmounted) return
	if (typeof route.path === 'string' && !isPipelineBuilderPath(route.path)) return

	const pId = route.params?.pipeline_id ? String(route.params.pipeline_id) : ''
	const cId = route.params?.canvas_id ? String(route.params.canvas_id) : ''
	if (!pId || !cId) return

	const seq = ++syncSeq
	const available = appHelper.getBaseURLs()
	let targetCluster: string | undefined

	if (available.length > 0) {
		const validCluster = resolvePipelineBuilderCluster({
			queryCluster: route.query?.cluster_url,
			activeClusterUrl: appStore.activeClusterURL,
			availableClusters: available,
			readonly: authStore.isClusterReadonly
		})
		if (validCluster) {
			appStore.activeClusterURL = validCluster
			targetCluster = validCluster

			const rawQueryCluster = normalizeClusterParam(route.query?.cluster_url)
			const resolvedQueryCluster = rawQueryCluster
				? appHelper.resolveClusterValue(rawQueryCluster)
				: null
			if (
				rawQueryCluster &&
				resolvedQueryCluster !== validCluster &&
				typeof router.replace === 'function'
			) {
				try {
					await router.replace({
						query: {
							...route.query,
							cluster_url: validCluster
						}
					})
				} catch {
					// Ignore transient router.replace errors
				}
			}
		}
	} else {
		targetCluster =
			(!authStore.isClusterReadonly
				? normalizeClusterParam(route.query?.cluster_url)
				: undefined) ||
			appHelper.getDefaultClusterValue() ||
			undefined
	}

	if (isUnmounted || seq !== syncSeq) return

	const nextKey = JSON.stringify([pId, cId, targetCluster ?? ''])
	if (nextKey === lastLoadedKey) return

	lastLoadedKey = nextKey
	store.selectedNode = undefined
	await store.loadBuilder(pId, cId, targetCluster)
}

watch(
	() => [
		route.path,
		route.params?.pipeline_id,
		route.params?.canvas_id,
		normalizeClusterParam(route.query?.cluster_url),
		getClusterListSignature(appHelper.getBaseURLs()),
		authStore.isClusterReadonly
	],
	() => {
		void syncBuilderFromRoute()
	}
)

onMounted(async () => {
	if (import.meta.client) {
		window.addEventListener('beforeunload', handleBeforeUnload)
		window.addEventListener('keydown', handleKeyDown)
	}

	await syncBuilderFromRoute()
})

onUnmounted(() => {
	isUnmounted = true
	syncSeq++
	closeConfirm()
	if (import.meta.client) {
		window.removeEventListener('beforeunload', handleBeforeUnload)
		window.removeEventListener('keydown', handleKeyDown)
	}

	store.selectedNode = undefined
	store.clusterUrl = null
})
</script>

<template>
	<div
		class="h-[calc(100vh-70px)] w-full p-2 bg-[#F8FAFC] dark:bg-slate-950 flex flex-col overflow-hidden"
	>
		<div
			class="relative flex-1 w-full h-full bg-white dark:bg-slate-900 border border-[#D8D9DB] dark:border-slate-800 rounded-[16px] overflow-hidden flex flex-col"
		>
			<div class="absolute top-4 left-4 right-4 z-40">
				<CanvasTopNav />
			</div>

			<main class="flex-1 w-full h-full relative overflow-hidden">
				<BuilderCanvas />
				<NodeConfigDrawer />
				<ProcessorGroupDrawer />
				<PreviewDataModal />
			</main>
		</div>
	</div>
</template>
