<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
	getProcessorModuleBadgeClass,
	mapProcessorsForPreviewDraft,
	usePipelineBuildStore
} from '@/stores/pipeline.builder.store'
import type { IGroupProcessorItem } from '@/stores/pipeline.builder.store'
import { useAppStore } from '@/stores/app.store'
import { AppWebSocket } from '@/app/services/websocket.service'
import appHelper from '@/app/helpers/app.helper'
import { formatUtcTime } from '@/app/helpers/date.helper'
import { computeAlignedJsonDiff } from '@/app/helpers/json-diff.helper'
import JsonDiffPane from './JsonDiffPane.vue'

interface ICapturedRecord {
	id: number
	sample?: number
	time: string
	status: string
	statusType: 'success' | 'danger' | 'warning'
	before: any
	after: any[]
	error?: string | null
}

const store = usePipelineBuildStore()
const appStore = useAppStore()

const modalState = computed(() => store.previewDataModal)
const isOpen = computed(() => modalState.value.isOpen)

const currentNode = computed(() => {
	const targetId = modalState.value.nodeId
	if (targetId) {
		const found = store.nodes.find((n: any) => n.id === targetId || n.node_id === targetId)
		if (found) return found
	}
	return store.selectedNode as any
})
const nodeId = computed(
	() => modalState.value.nodeId || currentNode.value?.node_id || currentNode.value?.id
)
const groupName = computed(
	() => currentNode.value?.data?.name || currentNode.value?.label || 'Processor Group'
)
const processorsList = computed<IGroupProcessorItem[]>(() => {
	const list = currentNode.value?.data?.processors
	if (list && list.length > 0) return list
	return []
})
const processorSaveStates = computed(() => store.getProcessorSaveStates(nodeId.value))

const stopAfterSeconds = ref(10)
const remainingSeconds = ref(10)
const isPooling = ref(false)
const loading = ref(false)
const capturedRecords = ref<ICapturedRecord[]>([])
const selectedRecordIndex = ref(0)
const viewMode = ref<'list' | 'detail'>('list')
const selectedOutputIndex = ref<number | 'all'>(0)
const syncScrollEnabled = ref(true)
const activeHunkIndex = ref(-1)
const beforePaneRef = ref<InstanceType<typeof JsonDiffPane> | null>(null)
const afterPaneRef = ref<InstanceType<typeof JsonDiffPane> | null>(null)
const recordListRef = ref<HTMLElement | null>(null)

const selectedProcessorIds = ref<string[]>([])
const activeSelectedProcessorIds = ref<string[] | null>(null)
const isRunSelectedActive = computed(
	() => activeSelectedProcessorIds.value !== null && activeSelectedProcessorIds.value.length > 0
)
const effectiveProcessorsForDraft = computed<IGroupProcessorItem[]>(() => {
	if (!isRunSelectedActive.value) return processorsList.value
	const activeSet = new Set(activeSelectedProcessorIds.value)
	return processorsList.value.filter((p) => activeSet.has(p.processor_id) && p.status !== false)
})
const draggedIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

let timer: ReturnType<typeof setInterval> | null = null
let noDataTimer: ReturnType<typeof setTimeout> | undefined
let activeConnectionToken = 0
let draftCounter = 0
let recordSeq = 0
let lastAcceptedProcessorsSignature = ''
const pendingDraftSignatures = new Map<number, string>()

function getActiveOrPendingProcessorsSignature(): string {
	let latestPending: string | undefined
	for (const signature of pendingDraftSignatures.values()) {
		latestPending = signature
	}
	return latestPending ?? lastAcceptedProcessorsSignature
}
let ws: AppWebSocket | undefined
let syncingFrom: 'before' | 'after' | 'programmatic' | null = null
let syncResetHandle: number | null = null

const activeRecord = computed<ICapturedRecord | undefined>(() => {
	return capturedRecords.value[selectedRecordIndex.value] || capturedRecords.value[0]
})

const activeRecordOutputs = computed<any[]>(() => {
	return activeRecord.value?.after ?? []
})

const isDiffActive = computed(() => {
	return (
		viewMode.value === 'detail' &&
		Boolean(activeRecord.value) &&
		activeRecordOutputs.value.length > 0 &&
		selectedOutputIndex.value !== 'all'
	)
})

const diffResult = computed(() => {
	if (!isDiffActive.value || !activeRecord.value) return null
	const idx =
		typeof selectedOutputIndex.value === 'number' &&
		selectedOutputIndex.value < activeRecordOutputs.value.length
			? selectedOutputIndex.value
			: 0
	const targetOutput = activeRecordOutputs.value[idx]
	return computeAlignedJsonDiff(activeRecord.value.before, targetOutput)
})

const diffStatusLabel = computed(() => {
	if (!activeRecord.value) return ''
	if (activeRecordOutputs.value.length === 0) return 'No output'
	if (selectedOutputIndex.value === 'all') return 'Viewing all outputs'
	const total = diffResult.value?.hunks.length ?? 0
	if (total === 0) return 'No changes'
	const current = activeHunkIndex.value >= 0 ? activeHunkIndex.value + 1 : 0
	return `${current} / ${total} diffs`
})

const allProcessorsSelected = computed(() => {
	if (processorsList.value.length === 0) return false
	return processorsList.value.every((p) => selectedProcessorIds.value.includes(p.processor_id))
})

const hasSomeProcessorsSelected = computed(() => {
	if (processorsList.value.length === 0) return false
	return processorsList.value.some((p) => selectedProcessorIds.value.includes(p.processor_id))
})

const selectAllCheckboxState = computed<boolean | 'indeterminate'>(() => {
	if (allProcessorsSelected.value) return true
	if (hasSomeProcessorsSelected.value) return 'indeterminate'
	return false
})

function toggleSelectAll() {
	if (isPooling.value || processorsList.value.length === 0) return
	if (allProcessorsSelected.value) {
		selectedProcessorIds.value = []
	} else {
		selectedProcessorIds.value = processorsList.value.map((p) => p.processor_id)
	}
}

function toggleSelectProcessor(id: string) {
	if (isPooling.value) return
	if (selectedProcessorIds.value.includes(id)) {
		selectedProcessorIds.value = selectedProcessorIds.value.filter((i) => i !== id)
	} else {
		selectedProcessorIds.value.push(id)
	}
}

function startNoDataTimer() {
	clearNoDataTimer()
	noDataTimer = setTimeout(() => {
		if (capturedRecords.value.length === 0) {
			pauseCapture()
		}
	}, 60000)
}

function clearNoDataTimer() {
	if (noDataTimer) {
		clearTimeout(noDataTimer)
		noDataTimer = undefined
	}
}

function handleWebSocketError(data: any) {
	appStore.showError('Failed to preview data', data?.detail || 'Error starting preview')
	stopCapture()
}

// Core drops the socket without a message when access is revoked or the token expires.
function handleUnexpectedClose(wasConnected: boolean) {
	const wasPreviewing = isPooling.value
	stopCapture()
	if (wasPreviewing && wasConnected) {
		appStore.showError(
			'Preview disconnected',
			'Your access may have changed or your session expired. Start the preview again to reconnect.'
		)
	} else if (wasPreviewing) {
		appStore.showError(
			'Preview could not start',
			'If this processor group is new, save the pipeline first. Otherwise, try again.'
		)
	}
	void store.refreshPermissions()
}

function resolveClusterBffPrefix(): string {
	const detailData = store.pipelineDetail as any
	const graphData = store.canvasGraph as any

	const rawCluster = String(
		store.clusterUrl ||
			detailData?.cluster_url ||
			detailData?.cluster_name ||
			detailData?.canvases?.[0]?.cluster_url ||
			detailData?.canvases?.[0]?.cluster_name ||
			graphData?.cluster_url ||
			graphData?.cluster_name ||
			appHelper.getDefaultClusterValue() ||
			''
	).trim()

	return appHelper.resolveClusterBffPrefix(rawCluster)
}

function resolvePreviewWebSocketPath(): string | null {
	const pId = store.pipelineId
	const cId = store.canvasId
	const targetNodeId = nodeId.value
	if (!pId || !cId || cId === 'default' || !targetNodeId) return null

	const clusterPrefix = resolveClusterBffPrefix()
	if (!clusterPrefix) return null

	return `${clusterPrefix}/ws/v1/pipelines/${pId}/canvases/${cId}/nodes/${targetNodeId}/preview`.replace(
		/^\/\//,
		'/'
	)
}

function sendDraft() {
	// Core ends the session when a caller without edit access sends a draft.
	if (!store.permissions.canPreviewDraft) return
	if (!ws || ws.readyState !== WebSocket.OPEN) return
	const processors = mapProcessorsForPreviewDraft(effectiveProcessorsForDraft.value)
	const signature = JSON.stringify(processors)
	const draftId = ++draftCounter
	pendingDraftSignatures.set(draftId, signature)
	ws.send(
		JSON.stringify({
			type: 'draft',
			id: draftId,
			processors
		})
	)
}

function isRecordListNearBottom(): boolean {
	const el = recordListRef.value
	if (!el) return true
	return el.scrollHeight - el.scrollTop - el.clientHeight <= 48
}

function scrollRecordListToBottom(shouldScroll: boolean) {
	if (!shouldScroll || viewMode.value !== 'list') return
	nextTick(() => {
		if (viewMode.value !== 'list') return
		const el = recordListRef.value
		if (el) {
			el.scrollTop = el.scrollHeight
		}
	})
}

function appendCapturedRecord(data: any) {
	const afterList = Array.isArray(data.after) ? data.after : []
	const recordError = typeof data.error === 'string' && data.error.length > 0 ? data.error : null
	let status = '200 OK'
	let statusType: 'success' | 'danger' | 'warning' = 'success'

	if (recordError && afterList.length === 0) {
		status = 'ERROR'
		statusType = 'danger'
	} else if (recordError) {
		status = 'WARNING'
		statusType = 'warning'
	} else if (afterList.length === 0) {
		status = 'FILTERED'
		statusType = 'warning'
	}

	const timeStr = formatUtcTime(new Date(), undefined, '00:00:00')
	const shouldAutoScroll = isRecordListNearBottom()

	capturedRecords.value.push({
		id: ++recordSeq,
		sample: typeof data.sample === 'number' ? data.sample : undefined,
		time: timeStr,
		status,
		statusType,
		before: data.before,
		after: afterList,
		error: recordError
	})
	scrollRecordListToBottom(shouldAutoScroll)
}

function handleServerMessage(data: any) {
	if (data?.type === 'reset') {
		recordSeq = 0
		capturedRecords.value = []
		selectedRecordIndex.value = 0
		viewMode.value = 'list'
		if (typeof data.draft_id === 'number') {
			const acceptedSignature = pendingDraftSignatures.get(data.draft_id)
			if (acceptedSignature !== undefined) {
				lastAcceptedProcessorsSignature = acceptedSignature
			}
			for (const id of pendingDraftSignatures.keys()) {
				if (id <= data.draft_id) {
					pendingDraftSignatures.delete(id)
				}
			}
		}
		if (isPooling.value) {
			startNoDataTimer()
		}
		return
	}

	if (data?.type === 'evict') {
		if (typeof data.sample === 'number') {
			const currentActiveId = activeRecord.value?.id
			capturedRecords.value = capturedRecords.value.filter((r) => r.sample !== data.sample)
			if (capturedRecords.value.length === 0) {
				selectedRecordIndex.value = 0
				viewMode.value = 'list'
			} else if (currentActiveId !== undefined) {
				const nextIdx = capturedRecords.value.findIndex((r) => r.id === currentActiveId)
				selectedRecordIndex.value = nextIdx !== -1 ? nextIdx : 0
			}
		}
		return
	}

	if (data?.type === 'draft_rejected') {
		if (typeof data.draft_id === 'number') {
			pendingDraftSignatures.delete(data.draft_id)
		} else {
			pendingDraftSignatures.clear()
		}
		activeSelectedProcessorIds.value = null
		pauseCapture()
		appStore.showError(
			'Draft processor rejected',
			data.detail || 'Failed to validate processor configuration'
		)
		return
	}

	if (data?.type === 'error') {
		handleWebSocketError(data)
		return
	}

	if (data?.type === 'record') {
		if (!isPooling.value) return
		appendCapturedRecord(data)
		if (capturedRecords.value.length > 0) {
			clearNoDataTimer()
		}
	}
}

function initWebSocket() {
	stopCapture()

	const path = resolvePreviewWebSocketPath()
	if (!path) return

	const hasNodeSnapshot = store.hasSavedProcessorSnapshot(nodeId.value)
	const hasUnsavedProcessors =
		(hasNodeSnapshot || store.isDirty) && store.hasUnsavedProcessorChanges(nodeId.value)
	draftCounter = 0
	recordSeq = 0
	pendingDraftSignatures.clear()
	lastAcceptedProcessorsSignature = hasUnsavedProcessors
		? ''
		: JSON.stringify(mapProcessorsForPreviewDraft(processorsList.value))

	activeConnectionToken++
	const currentToken = activeConnectionToken

	isPooling.value = true
	loading.value = true
	startTimer()
	let wasConnected = false

	try {
		ws = new AppWebSocket(path, { maxRetries: 0 })

		ws.addEventListener('open', () => {
			if (currentToken !== activeConnectionToken) return
			wasConnected = true
			loading.value = true
			if (hasUnsavedProcessors || isRunSelectedActive.value) {
				sendDraft()
			}
			if (capturedRecords.value.length === 0) {
				startNoDataTimer()
			}
		})

		ws.addEventListener('message', (e) => {
			if (currentToken !== activeConnectionToken) return
			try {
				const data: any = JSON.parse(e.data)
				handleServerMessage(data)
			} catch (err) {
				console.error('Failed to parse websocket message:', err)
			}
		})

		ws.addEventListener('close', () => {
			if (currentToken !== activeConnectionToken) return
			handleUnexpectedClose(wasConnected)
		})

		ws.addEventListener('error', () => {
			if (currentToken !== activeConnectionToken) return
			handleUnexpectedClose(wasConnected)
		})
	} catch (err) {
		if (currentToken === activeConnectionToken) {
			console.error('Failed to initialize WebSocket:', err)
			stopCapture()
		}
	}
}

function startTimer() {
	stopTimer()
	remainingSeconds.value = stopAfterSeconds.value || 10
	timer = setInterval(() => {
		if (remainingSeconds.value > 0) {
			remainingSeconds.value--
		} else {
			pauseCapture()
		}
	}, 1000)
}

function stopTimer() {
	if (timer) {
		clearInterval(timer)
		timer = null
	}
}

function pauseCapture() {
	stopTimer()
	clearNoDataTimer()
	if (ws && ws.readyState === WebSocket.OPEN) {
		ws.send(JSON.stringify({ type: 'pause' }))
	}
	isPooling.value = false
	loading.value = false
}

function resumeCapture() {
	if (ws && ws.readyState === WebSocket.OPEN) {
		ws.send(JSON.stringify({ type: 'resume' }))
		isPooling.value = true
		loading.value = true
		startTimer()
		if (capturedRecords.value.length === 0) {
			startNoDataTimer()
		}
		return
	}
	restartCapture()
}

function stopCapture() {
	activeConnectionToken++
	stopTimer()
	clearNoDataTimer()
	if (ws) {
		ws.close()
		ws = undefined
	}
	isPooling.value = false
	loading.value = false
}

function restartCapture() {
	capturedRecords.value = []
	selectedRecordIndex.value = 0
	viewMode.value = 'list'
	initWebSocket()
}

function handleRefreshCapture() {
	activeSelectedProcessorIds.value = null
	selectedProcessorIds.value = []
	restartCapture()
}

function selectRecord(idx: number) {
	selectedRecordIndex.value = idx
	viewMode.value = 'detail'
}

function selectRecordById(id: number) {
	const idx = capturedRecords.value.findIndex((r) => r.id === id)
	if (idx !== -1) {
		selectRecord(idx)
	}
}

function backToList() {
	viewMode.value = 'list'
}

function clearSyncResetHandle() {
	if (syncResetHandle !== null) {
		if (typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(syncResetHandle)
		} else {
			clearTimeout(syncResetHandle)
		}
		syncResetHandle = null
	}
}

function scheduleSyncReset() {
	clearSyncResetHandle()
	if (typeof requestAnimationFrame === 'function') {
		syncResetHandle = requestAnimationFrame(() => {
			syncingFrom = null
			syncResetHandle = null
		})
	} else {
		syncResetHandle = window.setTimeout(() => {
			syncingFrom = null
			syncResetHandle = null
		}, 0)
	}
}

function handlePaneScroll(
	source: 'before' | 'after',
	payload: { scrollTop: number; scrollLeft: number }
) {
	if (!syncScrollEnabled.value) return
	if (syncingFrom && syncingFrom !== source) return

	syncingFrom = source
	const targetPane = source === 'before' ? afterPaneRef.value : beforePaneRef.value
	targetPane?.setScroll(payload.scrollTop, payload.scrollLeft)
	scheduleSyncReset()
}

function jumpToDiff(direction: 'next' | 'prev') {
	const hunks = diffResult.value?.hunks ?? []
	if (hunks.length === 0) return

	let nextIdx: number
	if (direction === 'next') {
		nextIdx = activeHunkIndex.value < 0 ? 0 : (activeHunkIndex.value + 1) % hunks.length
	} else {
		nextIdx = activeHunkIndex.value <= 0 ? hunks.length - 1 : activeHunkIndex.value - 1
	}

	activeHunkIndex.value = nextIdx
	const targetHunk = hunks[nextIdx]
	if (!targetHunk) return

	syncingFrom = 'programmatic'
	beforePaneRef.value?.scrollToRow(targetHunk.startRow)
	afterPaneRef.value?.scrollToRow(targetHunk.startRow)
	scheduleSyncReset()
}

function handleClose() {
	stopCapture()
	store.closePreviewDataModal()
}

function handleAddProcessor() {
	if (isPooling.value || !nodeId.value) return
	store.openCreateProcessorFormModal(nodeId.value)
}

async function handleEditProcessor(item: IGroupProcessorItem) {
	if (isPooling.value || !nodeId.value) return
	await store.openEditProcessorFormModal(nodeId.value, item)
}

function handleToggleStatus(item: IGroupProcessorItem) {
	if (isPooling.value) return
	if (nodeId.value) {
		store.toggleProcessorStatus(nodeId.value, item.processor_id)
	}
}

function handleDeleteProcessor(item: IGroupProcessorItem) {
	if (isPooling.value) return
	if (nodeId.value) {
		store.removeProcessorFromGroup(nodeId.value, item.processor_id)
		selectedProcessorIds.value = selectedProcessorIds.value.filter(
			(id) => id !== item.processor_id
		)
	}
}

const selectedProcessors = computed(() =>
	processorsList.value.filter((p) => selectedProcessorIds.value.includes(p.processor_id))
)

const hasSelectedDisabled = computed(() => selectedProcessors.value.some((p) => p.status === false))

const hasSelectedActive = computed(() => selectedProcessors.value.some((p) => p.status !== false))

function syncSubsetDraftAndResume() {
	if (!ws || ws.readyState !== WebSocket.OPEN) {
		restartCapture()
		return
	}
	const nextSignature = JSON.stringify(
		mapProcessorsForPreviewDraft(effectiveProcessorsForDraft.value)
	)
	if (nextSignature !== getActiveOrPendingProcessorsSignature()) {
		sendDraft()
	}
	if (!isPooling.value) {
		resumeCapture()
	}
}

function getActiveSelectedProcessorIds(): string[] {
	return processorsList.value
		.filter((p) => selectedProcessorIds.value.includes(p.processor_id) && p.status !== false)
		.map((p) => p.processor_id)
}

function handleStartCapture() {
	const activeIds = getActiveSelectedProcessorIds()
	const allActiveCount = processorsList.value.filter((p) => p.status !== false).length
	if (activeIds.length > 0 && activeIds.length < allActiveCount) {
		activeSelectedProcessorIds.value = activeIds
	} else {
		activeSelectedProcessorIds.value = null
		if (activeIds.length === 0) {
			selectedProcessorIds.value = []
		}
	}
	syncSubsetDraftAndResume()
}

function handleRunSelected() {
	if (isPooling.value || !hasSelectedActive.value) return
	const activeIds = getActiveSelectedProcessorIds()
	if (activeIds.length === 0) return
	const allActiveCount = processorsList.value.filter((p) => p.status !== false).length
	activeSelectedProcessorIds.value = activeIds.length < allActiveCount ? activeIds : null
	syncSubsetDraftAndResume()
}

function handleRunOnlyProcessor(item: IGroupProcessorItem) {
	if (isPooling.value || item.status === false) return
	const allActiveCount = processorsList.value.filter((p) => p.status !== false).length
	selectedProcessorIds.value = [item.processor_id]
	activeSelectedProcessorIds.value = allActiveCount > 1 ? [item.processor_id] : null
	syncSubsetDraftAndResume()
}

function handleBulkEnable() {
	if (isPooling.value) return
	if (nodeId.value && selectedProcessorIds.value.length > 0) {
		store.bulkEnableProcessors(nodeId.value, selectedProcessorIds.value)
		selectedProcessorIds.value = []
	}
}

function handleBulkDisable() {
	if (isPooling.value) return
	if (nodeId.value && selectedProcessorIds.value.length > 0) {
		store.bulkDisableProcessors(nodeId.value, selectedProcessorIds.value)
		selectedProcessorIds.value = []
	}
}

function handleBulkDelete() {
	if (isPooling.value) return
	if (nodeId.value && selectedProcessorIds.value.length > 0) {
		store.bulkDeleteProcessors(nodeId.value, selectedProcessorIds.value)
		selectedProcessorIds.value = []
	}
}

function onDragStart(index: number, event: DragEvent) {
	if (isPooling.value) {
		event.preventDefault()
		return
	}
	draggedIndex.value = index
	if (event.dataTransfer) {
		event.dataTransfer.effectAllowed = 'move'
		event.dataTransfer.setData('text/plain', String(index))
	}
}

function onDragOver(index: number, event: DragEvent) {
	if (isPooling.value) return
	event.preventDefault()
	if (event.dataTransfer) {
		event.dataTransfer.dropEffect = 'move'
	}
	dragOverIndex.value = index
}

function onDrop(index: number, event: DragEvent) {
	if (isPooling.value) return
	event.preventDefault()
	if (draggedIndex.value !== null && draggedIndex.value !== index && nodeId.value) {
		store.reorderProcessorGroup(nodeId.value, draggedIndex.value, index)
	}
	draggedIndex.value = null
	dragOverIndex.value = null
}

function onDragEnd() {
	draggedIndex.value = null
	dragOverIndex.value = null
}

watch(
	() => processorsList.value.map((p) => `${p.processor_id}:${p.status !== false}`).join('|'),
	() => {
		const list = processorsList.value
		if (selectedProcessorIds.value.length > 0) {
			const validIds = new Set(list.map((p) => p.processor_id))
			const nextSelected = selectedProcessorIds.value.filter((id) => validIds.has(id))
			if (nextSelected.length !== selectedProcessorIds.value.length) {
				selectedProcessorIds.value = nextSelected
			}
		}
		if (!activeSelectedProcessorIds.value) return
		const remaining = activeSelectedProcessorIds.value.filter((id) =>
			list.some((p) => p.processor_id === id && p.status !== false)
		)
		if (remaining.length === 0) {
			activeSelectedProcessorIds.value = null
		} else if (remaining.length !== activeSelectedProcessorIds.value.length) {
			activeSelectedProcessorIds.value = remaining
		}
	}
)

watch(
	() => JSON.stringify(mapProcessorsForPreviewDraft(effectiveProcessorsForDraft.value)),
	(nextSignature) => {
		if (!isOpen.value || !isPooling.value) return
		if (nextSignature !== getActiveOrPendingProcessorsSignature()) {
			sendDraft()
		}
	}
)

watch(
	() => store.permissions.canPreviewDraft,
	(allowed) => {
		if (allowed) return
		activeSelectedProcessorIds.value = null
		selectedProcessorIds.value = []
	}
)

watch(
	() => isOpen.value,
	(open) => {
		if (open) {
			viewMode.value = 'list'
			restartCapture()
		} else {
			clearSyncResetHandle()
			syncingFrom = null
			activeSelectedProcessorIds.value = null
			selectedProcessorIds.value = []
			stopCapture()
		}
	}
)

watch(
	() => resolvePreviewWebSocketPath(),
	(newPath, oldPath) => {
		if (isOpen.value && newPath && newPath !== oldPath) {
			activeSelectedProcessorIds.value = null
			selectedProcessorIds.value = []
			restartCapture()
		}
	}
)

watch([() => activeRecord.value?.id, viewMode], () => {
	selectedOutputIndex.value = 0
	activeHunkIndex.value = -1
})

watch(
	() => selectedOutputIndex.value,
	() => {
		activeHunkIndex.value = -1
	}
)

watch(
	() => activeRecordOutputs.value.length,
	(len) => {
		if (typeof selectedOutputIndex.value === 'number' && selectedOutputIndex.value >= len) {
			selectedOutputIndex.value = 0
		}
	}
)

onMounted(() => {
	if (isOpen.value) {
		viewMode.value = 'list'
		restartCapture()
	}
})

onUnmounted(() => {
	clearSyncResetHandle()
	syncingFrom = null
	stopCapture()
})

function getStatusBadgeClass(statusType: string) {
	if (statusType === 'danger')
		return 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
	if (statusType === 'warning')
		return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
	return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
}
</script>

<template>
	<div
		v-if="isOpen"
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 lg:p-8 animate-in fade-in duration-150"
		@click.self="handleClose"
	>
		<div
			class="w-full max-w-[1240px] h-[85vh] bg-white dark:bg-slate-900 rounded-[16px] border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
		>
			<div
				class="flex items-center justify-between px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0"
			>
				<div class="flex items-center gap-3">
					<div class="flex items-center gap-2">
						<svg
							width="18"
							height="18"
							viewBox="0 0 24 24"
							fill="none"
							stroke="#0284C7"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<line x1="18" y1="20" x2="18" y2="10" />
							<line x1="12" y1="20" x2="12" y2="4" />
							<line x1="6" y1="20" x2="6" y2="14" />
						</svg>
						<h3
							class="m-0 !w-auto text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
						>
							Preview Data Mode
						</h3>
						<span
							v-if="groupName"
							:title="groupName"
							class="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap truncate max-w-[260px] shrink-0"
						>
							{{ groupName }}
						</span>
						<span
							class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-help"
							title="Collects incoming records for a data preview to verify pipeline transformations."
						>
							<svg
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
							>
								<circle cx="12" cy="12" r="10" />
								<line x1="12" y1="16" x2="12" y2="12" />
								<line x1="12" y1="8" x2="12.01" y2="8" />
							</svg>
						</span>
					</div>

					<div
						:class="[
							'px-2.5 py-0.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition-colors',
							isPooling
								? 'bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300 border border-sky-200 dark:border-sky-800'
								: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
						]"
					>
						<span
							:class="[
								'w-2 h-2 rounded-full',
								isPooling ? 'bg-[#0284C7] animate-ping' : 'bg-emerald-500'
							]"
						/>
						<span>{{
							isPooling
								? `Pooling Data (${remainingSeconds}s)`
								: 'Finished Pooling Data'
						}}</span>
					</div>
				</div>

				<div class="flex items-center gap-3">
					<div
						class="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
					>
						<span>Stop After</span>
						<input
							v-model.number="stopAfterSeconds"
							type="number"
							min="1"
							max="60"
							:disabled="isPooling"
							class="w-12 px-1.5 py-0.5 text-center text-xs font-semibold rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#0284C7] disabled:opacity-50"
						/>
						<span>Seconds</span>
					</div>

					<button
						type="button"
						class="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
						:title="isPooling ? 'Stop pooling' : 'Start pooling'"
						@click="isPooling ? pauseCapture() : handleStartCapture()"
					>
						<svg
							v-if="isPooling"
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill="currentColor"
							class="text-rose-500"
						>
							<rect x="5" y="5" width="14" height="14" rx="2" />
						</svg>
						<svg
							v-else
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill="currentColor"
							class="text-emerald-500"
						>
							<polygon points="5 3 19 12 5 21 5 3" />
						</svg>
					</button>

					<button
						type="button"
						class="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
						title="Refresh / Reconnect capture"
						@click="handleRefreshCapture"
					>
						<svg
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							:class="loading ? 'animate-spin text-amber-500' : 'text-amber-500'"
						>
							<polyline points="23 4 23 10 17 10" />
							<polyline points="1 20 1 14 7 14" />
							<path
								d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"
							/>
						</svg>
					</button>

					<div class="w-px h-5 bg-slate-200 dark:bg-slate-700" />

					<button
						type="button"
						class="w-7 h-7 flex items-center justify-center rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
						title="Close Modal"
						@click="handleClose"
					>
						✕
					</button>
				</div>
			</div>

			<div
				v-if="viewMode === 'detail' && activeRecord"
				data-testid="preview-diff-toolbar"
				class="px-6 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-3 shrink-0"
			>
				<div class="flex flex-wrap items-center gap-2 text-xs">
					<span class="font-semibold text-slate-700 dark:text-slate-200">
						JSON Diff
					</span>
					<span
						class="px-2 py-0.5 rounded bg-slate-200/60 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-mono text-[11px]"
					>
						Record #{{ activeRecord.id }}
					</span>
					<span
						v-if="activeRecordOutputs.length > 1"
						class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
					>
						{{ activeRecordOutputs.length }} Records
					</span>
					<div
						v-if="activeRecordOutputs.length > 1"
						class="flex items-center flex-wrap gap-1"
					>
						<button
							v-for="(_, outIdx) in activeRecordOutputs"
							:key="outIdx"
							type="button"
							:data-testid="`output-tab-${outIdx}`"
							:class="[
								'px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer',
								selectedOutputIndex === outIdx
									? 'bg-[#0284C7] text-white'
									: 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
							]"
							@click="selectedOutputIndex = outIdx"
						>
							#{{ outIdx + 1 }}
						</button>
						<button
							type="button"
							data-testid="output-tab-all"
							:class="[
								'px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer',
								selectedOutputIndex === 'all'
									? 'bg-[#0284C7] text-white'
									: 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
							]"
							@click="selectedOutputIndex = 'all'"
						>
							All
						</button>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<div class="flex items-center gap-1.5">
						<span
							data-testid="diff-counter"
							class="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px]"
						>
							{{ diffStatusLabel }}
						</span>
						<template v-if="diffResult && diffResult.hunks.length > 0">
							<span
								v-if="diffResult.addedCount > 0"
								class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 font-mono text-[10px] font-semibold"
							>
								+{{ diffResult.addedCount }}
							</span>
							<span
								v-if="diffResult.removedCount > 0"
								class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300 font-mono text-[10px] font-semibold"
							>
								-{{ diffResult.removedCount }}
							</span>
							<span
								v-if="diffResult.modifiedCount > 0"
								class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 font-mono text-[10px] font-semibold"
							>
								~{{ diffResult.modifiedCount }}
							</span>
						</template>
					</div>

					<div class="w-px h-4 bg-slate-200 dark:bg-slate-700" />

					<div class="flex items-center gap-1">
						<button
							type="button"
							data-testid="diff-prev-btn"
							title="Previous diff"
							:disabled="!diffResult || diffResult.hunks.length === 0"
							class="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
							@click="jumpToDiff('prev')"
						>
							Prev Diff
						</button>
						<button
							type="button"
							data-testid="diff-next-btn"
							title="Next diff"
							:disabled="!diffResult || diffResult.hunks.length === 0"
							class="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
							@click="jumpToDiff('next')"
						>
							Next Diff
						</button>
					</div>

					<div class="w-px h-4 bg-slate-200 dark:bg-slate-700" />

					<button
						type="button"
						data-testid="sync-scroll-toggle"
						:aria-pressed="syncScrollEnabled"
						:class="[
							'px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors cursor-pointer',
							syncScrollEnabled
								? 'border-sky-500/60 bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300'
								: 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400'
						]"
						@click="syncScrollEnabled = !syncScrollEnabled"
					>
						Sync Scroll: {{ syncScrollEnabled ? 'ON' : 'OFF' }}
					</button>
				</div>
			</div>

			<div
				v-if="viewMode === 'detail' && activeRecord?.error"
				data-testid="preview-record-error"
				class="px-6 py-1.5 border-b border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-sans shrink-0"
			>
				{{ activeRecord.error }}
			</div>

			<div class="flex-1 flex overflow-hidden">
				<div
					class="w-1/3 flex flex-col border-r border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900"
				>
					<div
						class="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0"
					>
						<div class="flex items-center gap-2">
							<span class="text-xs font-bold text-slate-800 dark:text-slate-200">
								Record Before
							</span>
							<span
								class="px-1.5 py-0.2 rounded text-[10px] bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold"
							>
								{{ capturedRecords.length }}
							</span>
						</div>

						<span
							v-if="viewMode === 'detail'"
							class="text-[11px] font-semibold text-[#0284C7] cursor-pointer hover:underline"
							@click="backToList"
						>
							View List
						</span>
					</div>

					<div
						ref="recordListRef"
						data-testid="preview-record-list-container"
						:class="[
							'flex-1 p-3 flex flex-col gap-2 min-h-0',
							viewMode === 'detail' ? 'overflow-hidden' : 'overflow-y-auto'
						]"
					>
						<div
							v-if="isPooling && capturedRecords.length === 0"
							class="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400"
						>
							<div
								class="w-8 h-8 rounded-full border-2 border-sky-500 border-t-transparent animate-spin mb-3"
							/>
							<div class="text-xs font-semibold text-slate-700 dark:text-slate-200">
								Listening for incoming WebSocket records...
							</div>
							<div class="text-[11px] text-slate-400 mt-1">
								Waiting for data flow through processor
							</div>
						</div>

						<div
							v-else-if="!isPooling && capturedRecords.length === 0"
							class="h-full flex flex-col items-center justify-center p-6 text-center"
						>
							<div
								class="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-500 mb-3 shadow-xs"
							>
								<svg
									width="24"
									height="24"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
								>
									<circle cx="12" cy="12" r="10" />
									<line x1="12" y1="8" x2="12" y2="12" />
									<line x1="12" y1="16" x2="12.01" y2="16" />
								</svg>
							</div>
							<div class="text-sm font-semibold text-slate-800 dark:text-slate-100">
								Sorry, Data not found.
							</div>
							<div
								class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-[220px]"
							>
								Check your configuration filters or wait for fresh polling entries.
							</div>
						</div>

						<template v-else-if="viewMode === 'list'">
							<div
								v-for="rec in capturedRecords"
								:key="rec.id"
								data-testid="preview-record-card"
								:class="[
									'p-3 rounded-lg border cursor-pointer transition-all flex flex-col gap-1.5 shadow-xs',
									activeRecord?.id === rec.id
										? 'border-[#0284C7] bg-sky-50/40 dark:bg-sky-950/30'
										: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/40 hover:border-sky-300'
								]"
								@click="selectRecordById(rec.id)"
							>
								<div class="flex items-center justify-between">
									<span class="text-[10px] text-slate-400 font-mono">
										[{{ rec.time }}]
									</span>
									<span
										:class="[
											'text-[9px] font-bold px-1.5 py-0.5 rounded tracking-wider',
											getStatusBadgeClass(rec.statusType)
										]"
									>
										{{ rec.status }}
									</span>
								</div>

								<div class="text-xs font-bold text-slate-900 dark:text-slate-100">
									Record #{{ rec.id }}
								</div>

								<div
									class="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate"
								>
									{{ JSON.stringify(rec.before) }}
								</div>
							</div>
						</template>

						<div
							v-else-if="isDiffActive && diffResult"
							class="flex-1 min-h-0 h-full bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
						>
							<JsonDiffPane
								ref="beforePaneRef"
								:rows="diffResult.rows"
								side="before"
								:active-hunk-index="activeHunkIndex"
								@scroll="handlePaneScroll('before', $event)"
							/>
						</div>

						<div
							v-else
							class="h-full bg-slate-50 dark:bg-slate-950 rounded-lg p-3 text-xs font-mono text-[#0284C7] dark:text-sky-300 overflow-auto border border-slate-200 dark:border-slate-800"
						>
							<pre v-if="activeRecord">{{
								JSON.stringify(activeRecord.before, null, 2)
							}}</pre>
						</div>
					</div>
				</div>

				<div
					class="w-1/3 flex flex-col border-r border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50/30 dark:bg-slate-950/20"
				>
					<div
						class="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0"
					>
						<span class="text-xs font-bold text-slate-800 dark:text-slate-200">
							Processors in Sequence
						</span>
						<span class="text-[11px] text-slate-400"> Pipeline Flow </span>
					</div>

					<div class="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
						<div
							v-if="viewMode === 'detail'"
							class="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800"
						>
							<button
								type="button"
								class="flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
								@click="backToList"
							>
								<svg
									width="14"
									height="14"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2.5"
								>
									<polyline points="15 18 9 12 15 6" />
								</svg>
								Back to List
							</button>
							<span class="text-[10px] text-slate-400 font-mono">
								Viewing Record #{{ activeRecord?.id }}
							</span>
						</div>

						<button
							v-if="store.permissions.canEdit"
							type="button"
							:disabled="isPooling"
							:title="isPooling ? 'Stop pooling to add a processor' : 'Add Processor'"
							class="w-full py-2 px-3 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
							@click="handleAddProcessor"
						>
							<svg
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2.5"
							>
								<line x1="12" y1="5" x2="12" y2="19" />
								<line x1="5" y1="12" x2="19" y2="12" />
							</svg>
							Add Processor
						</button>

						<div
							v-if="store.permissions.canEdit"
							class="flex items-center justify-between text-xs py-1 min-h-[32px] border-b border-slate-200 dark:border-slate-800"
						>
							<div
								data-testid="preview-select-all-trigger"
								:class="[
									'flex items-center gap-2 select-none',
									isPooling || processorsList.length === 0
										? 'cursor-not-allowed opacity-60'
										: 'cursor-pointer'
								]"
								@click="toggleSelectAll"
							>
								<UiCheckbox
									data-testid="preview-select-all-checkbox"
									:checked="selectAllCheckboxState"
									:disabled="isPooling || processorsList.length === 0"
									@click.stop
									@update:checked="toggleSelectAll"
								/>
								<span
									class="text-xs text-slate-600 dark:text-slate-300 font-medium"
								>
									{{
										selectedProcessors.length > 0
											? `${selectedProcessors.length} selected`
											: 'Select all'
									}}
								</span>
							</div>

							<div v-if="selectedProcessors.length > 0" class="shrink-0">
								<UiDropdownMenu>
									<UiDropdownMenuTrigger as-child>
										<button
											type="button"
											data-testid="preview-bulk-actions-trigger"
											:disabled="isPooling"
											class="p-1 rounded text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
											aria-label="Bulk actions"
											:title="
												isPooling
													? 'Stop pooling to modify processors'
													: 'Bulk actions'
											"
											@click.stop
										>
											<svg
												width="14"
												height="14"
												viewBox="0 0 24 24"
												fill="currentColor"
											>
												<circle cx="12" cy="5" r="1.75" />
												<circle cx="12" cy="12" r="1.75" />
												<circle cx="12" cy="19" r="1.75" />
											</svg>
										</button>
									</UiDropdownMenuTrigger>
									<UiDropdownMenuContent
										align="end"
										class="w-36 z-[60] py-1 text-xs"
									>
										<UiDropdownMenuItem
											data-testid="preview-bulk-run-selected"
											:disabled="!hasSelectedActive"
											class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
											@select="handleRunSelected"
										>
											Preview Selected
										</UiDropdownMenuItem>
										<UiDropdownMenuSeparator />
										<UiDropdownMenuItem
											v-if="hasSelectedDisabled"
											class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
											@select="handleBulkEnable"
										>
											Enable
										</UiDropdownMenuItem>
										<UiDropdownMenuItem
											v-if="hasSelectedActive"
											class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
											@select="handleBulkDisable"
										>
											Disable
										</UiDropdownMenuItem>
										<UiDropdownMenuSeparator
											v-if="hasSelectedDisabled || hasSelectedActive"
										/>
										<UiDropdownMenuItem
											class="px-3 py-1.5 text-xs text-rose-600 focus:text-rose-600 focus:bg-rose-50 dark:focus:bg-rose-950/50"
											@select="handleBulkDelete"
										>
											Delete
										</UiDropdownMenuItem>
									</UiDropdownMenuContent>
								</UiDropdownMenu>
							</div>
						</div>

						<div class="flex flex-col items-center gap-2">
							<template v-if="processorsList.length === 0">
								<div class="text-xs text-slate-400 py-8 text-center">
									No processors found in group
								</div>
							</template>

							<template
								v-else
								v-for="(proc, pIdx) in processorsList"
								:key="proc.processor_id"
							>
								<div
									:draggable="!isPooling && store.permissions.canEdit"
									:class="[
										'relative w-full p-2.5 rounded-lg border bg-white dark:bg-slate-900 shadow-xs flex items-center justify-between gap-2 transition-all',
										dragOverIndex === pIdx
											? 'border-sky-500 bg-sky-50/50 dark:bg-sky-950/30'
											: proc.status === false
												? 'opacity-60 border-slate-200 dark:border-slate-800'
												: 'border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-700'
									]"
									@dragstart="onDragStart(pIdx, $event)"
									@dragover="onDragOver(pIdx, $event)"
									@drop="onDrop(pIdx, $event)"
									@dragend="onDragEnd"
								>
									<div class="flex items-center gap-2 min-w-0">
										<div
											v-if="store.permissions.canEdit"
											:class="
												isPooling
													? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
													: 'text-slate-400 cursor-grab'
											"
										>
											<svg
												width="12"
												height="12"
												viewBox="0 0 24 24"
												fill="currentColor"
											>
												<circle cx="9" cy="5" r="1.5" />
												<circle cx="15" cy="5" r="1.5" />
												<circle cx="9" cy="12" r="1.5" />
												<circle cx="15" cy="12" r="1.5" />
											</svg>
										</div>

										<div
											v-if="store.permissions.canEdit"
											data-testid="preview-processor-checkbox-trigger"
											:class="
												isPooling
													? 'cursor-not-allowed opacity-60'
													: 'cursor-pointer'
											"
											@click.stop="toggleSelectProcessor(proc.processor_id)"
										>
											<UiCheckbox
												data-testid="preview-processor-checkbox"
												:checked="
													selectedProcessorIds.includes(proc.processor_id)
												"
												:disabled="isPooling"
												@click.stop
												@update:checked="
													toggleSelectProcessor(proc.processor_id)
												"
											/>
										</div>

										<div class="flex flex-col min-w-0">
											<span
												:class="[
													'text-xs font-semibold truncate',
													proc.status === false
														? 'text-slate-400 dark:text-slate-500 line-through'
														: 'text-slate-800 dark:text-slate-100'
												]"
											>
												{{ proc.name }}
											</span>
											<span
												data-testid="preview-processor-save-state"
												class="text-[10px] font-normal text-slate-500 dark:text-slate-400 leading-tight"
											>
												({{
													processorSaveStates[proc.processor_id] ??
													'draft'
												}})
											</span>
										</div>

										<span
											v-if="proc.status === false"
											class="text-[9px] font-bold px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider shrink-0"
										>
											Disabled
										</span>
									</div>

									<div class="flex items-center gap-2 shrink-0">
										<span
											:class="[
												'text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider',
												getProcessorModuleBadgeClass(proc.module, false)
											]"
										>
											{{ (proc.module || 'null').replace(/_/g, ' ') }}
										</span>

										<UiDropdownMenu>
											<UiDropdownMenuTrigger as-child>
												<button
													type="button"
													data-testid="preview-processor-actions-trigger"
													:disabled="isPooling"
													class="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
													:title="
														isPooling
															? 'Stop pooling to modify processors'
															: 'More Actions'
													"
													@click.stop
												>
													<svg
														width="14"
														height="14"
														viewBox="0 0 24 24"
														fill="currentColor"
													>
														<circle cx="12" cy="5" r="1.75" />
														<circle cx="12" cy="12" r="1.75" />
														<circle cx="12" cy="19" r="1.75" />
													</svg>
												</button>
											</UiDropdownMenuTrigger>
											<UiDropdownMenuContent
												align="end"
												class="w-36 z-[60] py-1 text-xs"
											>
												<UiDropdownMenuItem
													v-if="store.permissions.canPreviewDraft"
													data-testid="preview-processor-run-only"
													:disabled="proc.status === false"
													class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
													@select="handleRunOnlyProcessor(proc)"
												>
													Preview Processor
												</UiDropdownMenuItem>
												<UiDropdownMenuSeparator
													v-if="store.permissions.canPreviewDraft"
												/>
												<UiDropdownMenuItem
													class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
													@select="handleEditProcessor(proc)"
												>
													{{
														store.permissions.canEdit
															? 'View / Edit'
															: 'View'
													}}
												</UiDropdownMenuItem>
												<UiDropdownMenuItem
													v-if="store.permissions.canEdit"
													class="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200"
													@select="handleToggleStatus(proc)"
												>
													{{
														proc.status === false ? 'Enable' : 'Disable'
													}}
												</UiDropdownMenuItem>
												<UiDropdownMenuSeparator
													v-if="store.permissions.canEdit"
												/>
												<UiDropdownMenuItem
													v-if="store.permissions.canEdit"
													class="px-3 py-1.5 text-xs text-rose-600 focus:text-rose-600 focus:bg-rose-50 dark:focus:bg-rose-950/50"
													@select="handleDeleteProcessor(proc)"
												>
													Delete
												</UiDropdownMenuItem>
											</UiDropdownMenuContent>
										</UiDropdownMenu>
									</div>
								</div>

								<div
									v-if="pIdx < processorsList.length - 1"
									class="text-[#0284C7] py-0.5"
								>
									<svg
										width="14"
										height="14"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2.5"
										stroke-linecap="round"
										stroke-linejoin="round"
									>
										<line x1="12" y1="5" x2="12" y2="19" />
										<polyline points="19 12 12 19 5 12" />
									</svg>
								</div>
							</template>
						</div>
					</div>
				</div>

				<div class="w-1/3 flex flex-col overflow-hidden bg-white dark:bg-slate-900">
					<div
						class="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0"
					>
						<span class="text-xs font-bold text-slate-800 dark:text-slate-200">
							Record After
						</span>
						<span
							class="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1"
						>
							<span class="w-1.5 h-1.5 rounded-full bg-emerald-500" />
							Transformed Payload
						</span>
					</div>

					<div
						:class="[
							'flex-1 p-3 flex flex-col gap-2 min-h-0',
							viewMode === 'detail' ? 'overflow-hidden' : 'overflow-y-auto'
						]"
					>
						<div
							v-if="isPooling && capturedRecords.length === 0"
							class="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400"
						>
							<div
								class="w-8 h-8 rounded-full border-2 border-sky-500 border-t-transparent animate-spin mb-3"
							/>
							<div class="text-xs font-semibold text-slate-700 dark:text-slate-200">
								Listening for incoming WebSocket records...
							</div>
							<div class="text-[11px] text-slate-400 mt-1">
								Waiting for transformed payload
							</div>
						</div>

						<div
							v-else-if="!isPooling && capturedRecords.length === 0"
							class="h-full flex flex-col items-center justify-center p-6 text-center"
						>
							<div
								class="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-500 mb-3 shadow-xs"
							>
								<svg
									width="24"
									height="24"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
								>
									<circle cx="12" cy="12" r="10" />
									<line x1="12" y1="8" x2="12" y2="12" />
									<line x1="12" y1="16" x2="12.01" y2="16" />
								</svg>
							</div>
							<div class="text-sm font-semibold text-slate-800 dark:text-slate-100">
								Sorry, Data not found.
							</div>
							<div
								class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-[220px]"
							>
								Check your configuration filters or wait for fresh polling entries.
							</div>
						</div>

						<div
							v-else-if="viewMode === 'list'"
							class="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400"
						>
							<svg
								width="32"
								height="32"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
								class="text-slate-300 dark:text-slate-600 mb-2"
							>
								<path
									d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
								/>
								<polyline points="14 2 14 8 20 8" />
								<line x1="16" y1="13" x2="8" y2="13" />
								<line x1="16" y1="17" x2="8" y2="17" />
								<polyline points="10 9 9 9 8 9" />
							</svg>
							<span class="text-xs font-medium text-slate-500">
								Select a record from the list
							</span>
							<span class="text-[11px] text-slate-400 mt-0.5">
								Click any record in Record Before to view full transformation
							</span>
						</div>

						<div
							v-else-if="isDiffActive && diffResult"
							class="flex-1 min-h-0 h-full bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
						>
							<JsonDiffPane
								ref="afterPaneRef"
								:rows="diffResult.rows"
								side="after"
								:active-hunk-index="activeHunkIndex"
								@scroll="handlePaneScroll('after', $event)"
							/>
						</div>

						<div
							v-else
							class="flex-1 min-h-0 h-full bg-slate-50 dark:bg-slate-950 rounded-lg p-3 text-xs font-mono text-[#0284C7] dark:text-sky-300 flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800"
						>
							<pre
								v-if="
									activeRecordOutputs.length > 1 && selectedOutputIndex === 'all'
								"
								class="flex-1 min-h-0 overflow-auto"
								>{{ JSON.stringify(activeRecordOutputs, null, 2) }}</pre
							>
							<div v-else class="text-slate-400 italic text-center py-6">
								No transformation output produced
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>
