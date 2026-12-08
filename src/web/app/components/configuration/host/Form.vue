<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useHostsStore } from '@/stores/hosts.store'
import { useAuthStore } from '@/stores/auth.store'
import { FormMode } from '@@/shared/types/app.type'
import type { IHostForm, IHostFormTemplate } from '@@/shared/types/host.type'
import { CreateHostRequest, UpdateHostRequest } from '@@/shared/generated/patrolliAPI.schemas.type'
import { hostHints } from '@/app/services/forms/ui-hints/host.hints'
import {
	appendCloneSuffix,
	getFormTitle,
	isCreateLikeMode,
	isEditOrCloneMode
} from '@/app/helpers/clone.helper'

import appHelper from '@/app/helpers/app.helper'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import AppInputCluster from '@/components/app/input/AppInputCluster.vue'
import AppInputSelect from '@/components/app/input/AppInputSelect.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import AppInputLabel from '@/components/app/input/Label.vue'
import ModalUnapplyTemplate from '@/components/configuration/host/ModalUnapplyTemplate.vue'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'

const emits = defineEmits(['after:submit'])
const props = withDefaults(
	defineProps<{
		showTitle?: boolean
		showCancel?: boolean
		footerFull?: boolean
	}>(),
	{
		showTitle: true,
		showCancel: true,
		footerFull: false
	}
)

const store = useHostsStore()
const authStore = useAuthStore()
const { isClusterReadonly } = storeToRefs(authStore)
const { hostFormMode, currentHost, loading, formNodesError } = storeToRefs(store)

const dynamicFormRef = ref<InstanceType<typeof DynamicZodForm> | null>(null)
const selectedCluster = ref(appHelper.getDefaultClusterValue())
const form = ref<IHostForm>({
	adm_status: 1,
	labels: JSON.stringify({}),
	name: ''
})

const formTemplate = reactive<IHostFormTemplate>({
	template_id: []
})

const showUnapplyModal = ref(false)
const unlinkedTemplatesToConfirm = ref<Array<{ template_id: string; name: string }>>([])
const pendingFormData = ref<any>(null)

const isCloneMode = computed(() => hostFormMode.value === FormMode.CLONE)
const formTitle = computed(() => getFormTitle(hostFormMode.value, 'Host'))
const activeSchema = computed(() =>
	hostFormMode.value === FormMode.UPDATE ? UpdateHostRequest : CreateHostRequest
)

const monitoringMode = ref<'auto' | 'sticky'>('auto')
const stickyNodeUuid = ref<string>('')
const initialMonitoring = ref<{ isSticky: boolean; nodeUuid: string | null }>({
	isSticky: false,
	nodeUuid: null
})

const formatNodeStatus = (status?: string) => {
	if (!status) return 'Unknown'
	return status.charAt(0).toUpperCase() + status.slice(1)
}

const nodeOptions = computed(() => {
	const options = store.selection.formNodes.map((node) => ({
		value: node.node_id,
		label: node.name,
		subLabel: formatNodeStatus(node.op_status),
		disabled: node.op_status !== 'active',
		op_status: node.op_status
	}))

	if (
		hostFormMode.value === FormMode.UPDATE &&
		initialMonitoring.value.isSticky &&
		initialMonitoring.value.nodeUuid &&
		!options.some((opt) => opt.value === initialMonitoring.value.nodeUuid)
	) {
		options.push({
			value: initialMonitoring.value.nodeUuid,
			label: currentHost.value?.monitored_by_node_name || initialMonitoring.value.nodeUuid,
			subLabel: loading.value.formNodes
				? 'Loading...'
				: formNodesError.value
					? undefined
					: 'Unavailable',
			disabled: true,
			op_status: 'unknown'
		})
	}

	return options
})

const isStickyNodeInactive = computed(() => {
	if (loading.value.formNodes || Boolean(formNodesError.value)) return false
	if (monitoringMode.value !== 'sticky' || !stickyNodeUuid.value) return false
	const selectedOpt = nodeOptions.value.find((opt) => opt.value === stickyNodeUuid.value)
	return Boolean(selectedOpt?.disabled)
})

const retryFetchFormNodes = () => {
	if (selectedCluster.value) {
		store.fetchFormNodes([selectedCluster.value])
	}
}

const syncMonitoringToForm = (updateModelValue?: (val: any) => void) => {
	const nextVal =
		monitoringMode.value === 'sticky'
			? { sticky: { node_uuid: stickyNodeUuid.value } }
			: hostFormMode.value === FormMode.UPDATE && initialMonitoring.value.isSticky
				? 'auto'
				: undefined
	form.value.monitoring = nextVal
	updateModelValue?.(nextVal)
}

const onMonitoringModeChange = (mode: 'auto' | 'sticky', updateModelValue?: (val: any) => void) => {
	monitoringMode.value = mode
	if (mode === 'auto') {
		stickyNodeUuid.value = ''
	} else if (
		!stickyNodeUuid.value &&
		hostFormMode.value === FormMode.UPDATE &&
		initialMonitoring.value.isSticky &&
		initialMonitoring.value.nodeUuid
	) {
		stickyNodeUuid.value = initialMonitoring.value.nodeUuid
	}
	syncMonitoringToForm(updateModelValue)
}

const onStickyNodeChange = (nodeId: string, updateModelValue?: (val: any) => void) => {
	stickyNodeUuid.value = nodeId || ''
	syncMonitoringToForm(updateModelValue)
}

const monitoringNodeError = (slotError?: string) => {
	const issues = dynamicFormRef.value?.issues || {}
	return issues['monitoring.sticky.node_uuid'] || issues['monitoring'] || slotError || ''
}

const saveOrUpdate = async (
	validFormData: any,
	unapplyChoices: { template_id: string; keep_items: boolean }[] = []
) => {
	loading.value.form = true
	let res

	if (typeof validFormData.labels === 'string') {
		try {
			validFormData.labels = JSON.parse(validFormData.labels || '{}')
		} catch {
			validFormData.labels = {}
		}
	} else if (!validFormData.labels || typeof validFormData.labels !== 'object') {
		validFormData.labels = {}
	}

	if (isCreateLikeMode(hostFormMode.value)) {
		if (monitoringMode.value === 'auto') {
			delete validFormData.monitoring
		} else {
			validFormData.monitoring = { sticky: { node_uuid: stickyNodeUuid.value } }
		}
		res = await store.createHost(validFormData, formTemplate, [selectedCluster.value])
	} else {
		const isUnchangedAuto = !initialMonitoring.value.isSticky && monitoringMode.value === 'auto'
		const isUnchangedSticky =
			initialMonitoring.value.isSticky &&
			monitoringMode.value === 'sticky' &&
			stickyNodeUuid.value === initialMonitoring.value.nodeUuid

		if (isUnchangedAuto || isUnchangedSticky) {
			delete validFormData.monitoring
		} else if (initialMonitoring.value.isSticky && monitoringMode.value === 'auto') {
			validFormData.monitoring = 'auto'
		} else {
			validFormData.monitoring = { sticky: { node_uuid: stickyNodeUuid.value } }
		}

		res = await store.updateHost(
			currentHost.value?.host_id ?? '',
			validFormData,
			formTemplate,
			unapplyChoices,
			[selectedCluster.value]
		)
	}
	return res
}

const handleFormSubmit = async (validFormData: any) => {
	if (
		!selectedCluster.value ||
		(Array.isArray(selectedCluster.value) && !selectedCluster.value[0])
	) {
		return
	}
	loading.value.form = true

	if (hostFormMode.value === FormMode.UPDATE) {
		const existingTemplateIds = currentHost.value?.templates?.map((t) => t.template_id) || []
		const newTemplateIds = formTemplate.template_id || []

		const toUnapplyIds = existingTemplateIds.filter((tid) => !newTemplateIds.includes(tid))

		if (toUnapplyIds.length > 0) {
			unlinkedTemplatesToConfirm.value =
				currentHost.value?.templates
					?.filter((t) => toUnapplyIds.includes(t.template_id || ''))
					.map((t) => ({
						template_id: t.template_id || '',
						name: t.name || ''
					})) || []
			pendingFormData.value = { ...validFormData }
			showUnapplyModal.value = true
			loading.value.form = false
			return // Pause submission
		}
	}

	const res = await saveOrUpdate({ ...validFormData })
	if (res) {
		closeFormModal()
		emits('after:submit')
	} else {
		loading.value.form = false
	}
}

const triggerSubmit = () => {
	dynamicFormRef.value?.validateAndSubmit()
}

const onConfirmUnapply = async (unapplyChoices: { template_id: string; keep_items: boolean }[]) => {
	showUnapplyModal.value = false
	loading.value.form = true
	try {
		const res = await saveOrUpdate(pendingFormData.value, unapplyChoices)
		if (res) {
			closeFormModal()
			emits('after:submit')
		} else {
			loading.value.form = false
		}
	} catch {
		loading.value.form = false
	}
}

const closeFormModal = () => {
	loading.value.form = false

	if (props.showCancel) {
		store.toggleHostModalForm(false)
	}
}

const isInitializing = ref(true)
let hasPopulatedInitialTemplates = false

onMounted(() => {
	if (isEditOrCloneMode(hostFormMode.value)) {
		form.value.labels =
			typeof currentHost.value?.labels === 'object' && currentHost.value?.labels !== null
				? JSON.stringify(currentHost.value?.labels)
				: (currentHost.value?.labels as unknown as string) || JSON.stringify({})
		form.value.name =
			hostFormMode.value === FormMode.CLONE
				? appendCloneSuffix(currentHost.value?.name)
				: (currentHost.value?.name ?? '')
		form.value.adm_status = currentHost.value?.adm_status ?? 1
	}

	if (
		hostFormMode.value === FormMode.UPDATE &&
		currentHost.value?.sticky_monitored_by &&
		currentHost.value?.monitored_by
	) {
		monitoringMode.value = 'sticky'
		stickyNodeUuid.value = currentHost.value.monitored_by
		initialMonitoring.value = {
			isSticky: true,
			nodeUuid: currentHost.value.monitored_by
		}
		form.value.monitoring = { sticky: { node_uuid: currentHost.value.monitored_by } }
	} else {
		monitoringMode.value = 'auto'
		stickyNodeUuid.value = ''
		initialMonitoring.value = { isSticky: false, nodeUuid: null }
		form.value.monitoring = undefined
	}

	const activeClusterURL = appHelper.getDefaultClusterValue()
	selectedCluster.value = appHelper.getClusterValue(
		currentHost.value?.cluster_name || currentHost.value?.cluster_url || activeClusterURL
	)

	store.fetchTemplates([selectedCluster.value])
	store.fetchFormNodes([selectedCluster.value])

	nextTick(() => {
		isInitializing.value = false
	})
})

watch(selectedCluster, (newVal, oldVal) => {
	if (!isInitializing.value && newVal !== oldVal) {
		hasPopulatedInitialTemplates = true
		formTemplate.template_id = []
		stickyNodeUuid.value = ''
		if (monitoringMode.value === 'sticky') {
			form.value.monitoring = { sticky: { node_uuid: '' } }
		}
		store.fetchTemplates([newVal])
		store.fetchFormNodes([newVal])
	}
})

store.$onAction((context) => {
	if (context.name === 'fetchTemplates') {
		context.after(() => {
			if (!hasPopulatedInitialTemplates && isEditOrCloneMode(hostFormMode.value)) {
				hasPopulatedInitialTemplates = true
				context.store.currentHost?.templates?.forEach((template) => {
					formTemplate.template_id?.push(template.template_id)
				})
			}
		})
	}
})
</script>

<template>
	<div class="host-form-wrapper space-y-4">
		<div v-if="showTitle" class="flex flex-row gap-3 items-center pb-2">
			<div
				class="flex flex-row justify-center items-center p-2 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
			>
				<UiIcon name="server" size="20px" />
			</div>
			<h4 class="text-base font-semibold text-foreground">
				{{ formTitle }}
			</h4>
		</div>

		<div class="flex flex-col gap-2 max-h-[calc(100vh-325px)] overflow-auto p-1">
			<DynamicZodForm
				ref="dynamicFormRef"
				v-model="form"
				:initial-data="hostFormMode === FormMode.UPDATE ? currentHost : null"
				:schema="activeSchema"
				:hints="hostHints"
				:disabled="loading.form"
				:loading="loading.form"
				@submit="handleFormSubmit"
			>
				<template #field:name="{ error, updateModelValue }">
					<div class="flex flex-col gap-2">
						<AppInputText
							v-model="form.name"
							@update:model-value="(val: any) => updateModelValue?.(val)"
							variant="outline"
							placeholder="Name of hosts"
							label-class="font-semibold"
							label="Name"
							required
							:error="error"
						/>
						<AppInputCluster
							v-model="selectedCluster"
							label="Cluster"
							required
							:disabled="hostFormMode === FormMode.UPDATE || isClusterReadonly"
						/>
					</div>
				</template>

				<template #field:monitoring="{ error, updateModelValue }">
					<div class="flex flex-col gap-2">
						<span
							id="monitoring-assignment-label"
							class="text-sm font-semibold text-foreground"
						>
							Monitoring Assignment
						</span>
						<div
							role="radiogroup"
							aria-labelledby="monitoring-assignment-label"
							class="grid grid-cols-2 gap-2"
						>
							<button
								type="button"
								role="radio"
								:aria-checked="monitoringMode === 'auto'"
								data-testid="monitoring-mode-auto"
								:disabled="loading.form"
								class="flex flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left text-sm transition-colors"
								:class="
									monitoringMode === 'auto'
										? 'border-primary bg-primary/5 text-foreground'
										: 'border-input bg-background text-muted-foreground hover:bg-muted/40'
								"
								@click="onMonitoringModeChange('auto', updateModelValue)"
							>
								<span class="font-medium">Auto</span>
								<span class="text-xs text-muted-foreground">
									Automatic cluster balancing
								</span>
							</button>
							<button
								type="button"
								role="radio"
								:aria-checked="monitoringMode === 'sticky'"
								data-testid="monitoring-mode-sticky"
								:disabled="loading.form"
								class="flex flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left text-sm transition-colors"
								:class="
									monitoringMode === 'sticky'
										? 'border-primary bg-primary/5 text-foreground'
										: 'border-input bg-background text-muted-foreground hover:bg-muted/40'
								"
								@click="onMonitoringModeChange('sticky', updateModelValue)"
							>
								<span class="font-medium">Sticky</span>
								<span class="text-xs text-muted-foreground">
									Pin host to an active node
								</span>
							</button>
						</div>

						<div v-if="monitoringMode === 'sticky'" class="mt-1 flex flex-col gap-1.5">
							<AppInputAutocomplete
								:model-value="stickyNodeUuid"
								label="Cluster Node"
								placeholder="Select an active node"
								:options="nodeOptions"
								sub-label-key="subLabel"
								:loading="loading.formNodes"
								:disabled="loading.form"
								required
								:error="monitoringNodeError(error)"
								@update:model-value="
									(val: any) => onStickyNodeChange(val, updateModelValue)
								"
							/>
							<div
								v-if="!loading.formNodes && formNodesError"
								data-testid="form-nodes-error"
								class="flex items-center justify-between gap-2 text-xs text-destructive"
							>
								<span>{{ formNodesError }}</span>
								<button
									type="button"
									data-testid="retry-fetch-form-nodes"
									:disabled="loading.form || loading.formNodes"
									class="font-medium underline underline-offset-2 hover:text-destructive/80 disabled:opacity-50"
									@click="retryFetchFormNodes"
								>
									Retry
								</button>
							</div>
							<p
								v-if="
									isStickyNodeInactive &&
									hostFormMode === FormMode.UPDATE &&
									stickyNodeUuid === initialMonitoring.nodeUuid
								"
								data-testid="sticky-inactive-node-warning"
								class="text-xs text-amber-600 dark:text-amber-400"
							>
								Current sticky node is not active. Leave unchanged to keep the
								current assignment, or switch to Auto or another active node.
							</p>
						</div>
					</div>
				</template>

				<template #field:labels="{ error, updateModelValue }">
					<div class="flex flex-col gap-2">
						<AppInputLabel
							v-model="form.labels"
							@update:model-value="(val: any) => updateModelValue?.(val)"
							label="Labels"
							required
							:error="error"
						/>
						<AppInputSelect
							v-model="formTemplate.template_id"
							variant="outline"
							placeholder="Select Templates"
							label-class="font-semibold"
							label="Templates"
							:options="store.selection.templates"
							search
							multiple
						/>
					</div>
				</template>
			</DynamicZodForm>
		</div>

		<div class="flex items-center justify-end gap-2 pt-4">
			<slot name="footer"></slot>
			<UiButton
				v-if="props.showCancel"
				variant="outline"
				size="sm"
				:class="{ 'flex-1 w-full': props.footerFull }"
				:disabled="loading.form"
				type="button"
				@click="closeFormModal"
			>
				Cancel
			</UiButton>
			<UiButton
				size="sm"
				:class="{ 'flex-1 w-full': props.footerFull }"
				:disabled="loading.form"
				type="button"
				@click="triggerSubmit"
			>
				<UiIcon
					v-if="loading.form"
					name="loading"
					class="animate-spin mr-1.5"
					size="14px"
				/>
				{{ isCloneMode ? 'Save Clone' : 'Save' }}
			</UiButton>
		</div>

		<ModalUnapplyTemplate
			:show-modal="showUnapplyModal"
			:unlinked-templates="unlinkedTemplatesToConfirm"
			@confirm="onConfirmUnapply"
			@dismiss="showUnapplyModal = false"
		/>
	</div>
</template>
