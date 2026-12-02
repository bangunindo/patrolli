<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { toast } from 'vue-sonner'
import { useTemplatesStore } from '@/stores/templates.store'
import { useAuthStore } from '@/stores/auth.store'
import { FormMode } from '@@/shared/types/app.type'
import type { ITemplate, ITemplateForm } from '@@/shared/types/template.type'
import { CreateTemplateRequest } from '@@/shared/generated/patrolliAPI.schemas.type'
import { templateHints } from '@/app/services/forms/ui-hints/host.hints'
import templatesApi from '@/app/api/templates.api'

import appHelper from '@/app/helpers/app.helper'
import {
	appendCloneSuffix,
	getFormTitle,
	isCreateLikeMode,
	isEditOrCloneMode
} from '@/app/helpers/clone.helper'
import AppInputCluster from '@/components/app/input/AppInputCluster.vue'
import AppInputSelect from '@/components/app/input/AppInputSelect.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'
import AppInputLabel from '@/components/app/input/Label.vue'
import ModalUnlinkTemplate from '@/components/configuration/templates/ModalUnlinkTemplate.vue'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'

const templatesStore = useTemplatesStore()
const authStore = useAuthStore()

const { templateModalShow, currentTemplate, templateFormMode, loading, templates } =
	storeToRefs(templatesStore)
const { isClusterReadonly } = storeToRefs(authStore)

const dynamicFormRef = ref<InstanceType<typeof DynamicZodForm> | null>(null)
const selectedCluster = ref(appHelper.getDefaultClusterValue())
const form = ref<ITemplateForm>({
	labels: JSON.stringify({}),
	name: ''
})

const formTemplate = reactive({
	template_ids: [] as string[]
})

const showUnlinkModal = ref(false)
const unlinkedTemplatesToConfirm = ref<Array<{ template_id: string; name: string }>>([])
const pendingFormData = ref<{
	form: ITemplateForm
	linkIds: string[]
	unlinkChoices: { unlink_from_template_id: string; keep_items: boolean }[]
} | null>(null)

const linkTemplateOptions = ref<ITemplate[]>([])

const fetchAvailableTemplates = async () => {
	try {
		const clusterURLs = selectedCluster.value ? [selectedCluster.value] : undefined
		const res = await templatesApi.getTemplates({ limit: 100 }, clusterURLs)
		if (res?.success && res.data?.templates) {
			linkTemplateOptions.value = res.data.templates
		}
	} catch (e) {
		console.error('Failed to fetch available templates for linking', e)
	}
}

// Compute templates for selection (excluding current template to prevent self-linking)
const availableTemplates = computed(() => {
	const source =
		linkTemplateOptions.value.length > 0 ? linkTemplateOptions.value : templates.value
	if (templateFormMode.value === FormMode.UPDATE && currentTemplate.value) {
		return source.filter((t) => t.template_id !== currentTemplate.value?.template_id)
	}
	return source
})

const isCloneMode = computed(() => templateFormMode.value === FormMode.CLONE)
const formTitle = computed(() => getFormTitle(templateFormMode.value, 'Template'))
const isInitializing = ref(true)

const saveOrUpdate = async (
	formData: ITemplateForm,
	linkIds: string[],
	unlinkChoices: { unlink_from_template_id: string; keep_items: boolean }[]
) => {
	try {
		let templateId = ''
		const clusterURLs = [selectedCluster.value]

		let payload: any = { ...formData }
		if (typeof payload.labels === 'string') {
			try {
				payload.labels = JSON.parse(payload.labels || '{}')
			} catch {
				payload.labels = {}
			}
		} else if (!payload.labels || typeof payload.labels !== 'object') {
			payload.labels = {}
		}

		if (isCreateLikeMode(templateFormMode.value)) {
			const res = await templatesStore.createTemplate(payload, clusterURLs)
			if (res && res.data) {
				templateId = res.data.template_id
			}
		} else {
			templateId = currentTemplate.value?.template_id ?? ''
			await templatesStore.updateTemplate(templateId, payload, clusterURLs)
		}

		if (templateId) {
			if (unlinkChoices.length > 0) {
				await templatesStore.unlinkTemplatesFor(templateId, unlinkChoices, clusterURLs)
			}
			if (linkIds.length > 0) {
				await templatesStore.linkTemplatesFor(templateId, linkIds, clusterURLs)
			}

			if (isCloneMode.value && currentTemplate.value?.template_id) {
				const sourceCluster = appHelper.getClusterValue(
					currentTemplate.value.cluster_name ||
						currentTemplate.value.cluster_url ||
						appHelper.getDefaultClusterValue()
				)
				const cloneResult = await templatesStore.cloneTemplateItems(
					currentTemplate.value.template_id,
					templateId,
					sourceCluster ? [sourceCluster] : undefined,
					clusterURLs
				)
				const formatFailureSummary = (
					failures: Array<{ itemId: string; name?: string; reason: string }>
				) => {
					if (failures.length === 0) return ''
					const preview = failures
						.slice(0, 3)
						.map((f) => f.name || f.itemId)
						.join(', ')
					const remaining = failures.length - 3
					return remaining > 0
						? ` Failed items: ${preview} (+${remaining} more).`
						: ` Failed items: ${preview}.`
				}

				const failureSummary = formatFailureSummary(cloneResult.failures)

				if (cloneResult.fetchFailed) {
					toast.warning('Template cloned with incomplete items', {
						description:
							cloneResult.total > 0
								? `Failed to fetch all source items. ${cloneResult.succeeded} of ${cloneResult.total} fetched items were cloned.${failureSummary}`
								: 'Failed to fetch source template items. The cloned template was created without items.'
					})
				} else if (cloneResult.failed > 0) {
					toast.warning('Template cloned with partial item failures', {
						description: `${cloneResult.succeeded} of ${cloneResult.total} template items were cloned (${cloneResult.failed} failed).${failureSummary}`
					})
				}
			}

			await templatesStore.fetchTemplates()
		}

		return true
	} catch (e) {
		console.error('Failed to save template and links', e)
		return false
	}
}

const handleFormSubmit = (validFormData: any) => {
	if (
		!selectedCluster.value ||
		(Array.isArray(selectedCluster.value) && !selectedCluster.value[0])
	) {
		return
	}
	const existingTemplateIds =
		templateFormMode.value === FormMode.UPDATE
			? currentTemplate.value?.links_to_templates?.map((t) => t.template_id) || []
			: []
	const newTemplateIdsRaw = formTemplate.template_ids || []
	const newTemplateIds = Array.isArray(newTemplateIdsRaw)
		? newTemplateIdsRaw
		: [newTemplateIdsRaw]

	const toLinkIds = newTemplateIds.filter((tid) => !existingTemplateIds.includes(tid))
	const toUnlinkIds = existingTemplateIds.filter((tid) => !newTemplateIds.includes(tid))

	pendingFormData.value = { form: { ...validFormData }, linkIds: toLinkIds, unlinkChoices: [] }

	if (toUnlinkIds.length > 0) {
		unlinkedTemplatesToConfirm.value = existingTemplateIds
			.filter((tid) => toUnlinkIds.includes(tid))
			.map((tid) => {
				const linkedTemplate = currentTemplate.value?.links_to_templates?.find(
					(t) => t.template_id === tid
				)
				return { template_id: tid, name: linkedTemplate?.name || tid }
			})
		showUnlinkModal.value = true
	} else {
		saveOrUpdate(
			pendingFormData.value.form,
			pendingFormData.value.linkIds,
			pendingFormData.value.unlinkChoices
		).then((res) => {
			if (res) {
				closeFormModal()
			} else {
				loading.value.form = false
			}
		})
	}
}

const triggerSubmit = () => {
	dynamicFormRef.value?.validateAndSubmit()
}

const onConfirmUnlink = async (
	unlinkChoices: { unlink_from_template_id: string; keep_items: boolean }[]
) => {
	showUnlinkModal.value = false
	if (pendingFormData.value) {
		pendingFormData.value.unlinkChoices = unlinkChoices
		const res = await saveOrUpdate(
			pendingFormData.value.form,
			pendingFormData.value.linkIds,
			pendingFormData.value.unlinkChoices
		)
		if (res) {
			closeFormModal()
		} else {
			loading.value.form = false
		}
	}
}

const closeFormModal = () => {
	loading.value.form = false
	formTemplate.template_ids = [] // reset multiselect on close
	templatesStore.toggleTemplateModalForm(false)
}

const initFormState = async (isOpen: boolean) => {
	if (!isOpen) return
	isInitializing.value = true
	try {
		if (isEditOrCloneMode(templateFormMode.value) && currentTemplate.value) {
			form.value.labels =
				typeof currentTemplate.value?.labels === 'object' &&
				currentTemplate.value?.labels !== null
					? JSON.stringify(currentTemplate.value?.labels)
					: (currentTemplate.value?.labels as unknown as string) || JSON.stringify({})
			form.value.name =
				templateFormMode.value === FormMode.CLONE
					? appendCloneSuffix(currentTemplate.value?.name)
					: (currentTemplate.value?.name ?? '')

			if (currentTemplate.value?.links_to_templates) {
				formTemplate.template_ids = currentTemplate.value.links_to_templates.map(
					(t) => t.template_id
				)
			} else {
				formTemplate.template_ids = []
			}
		} else {
			form.value.name = ''
			form.value.labels = JSON.stringify({})
			formTemplate.template_ids = []
		}

		const activeClusterURL = appHelper.getDefaultClusterValue()
		selectedCluster.value = appHelper.getClusterValue(
			currentTemplate.value?.cluster_name ||
				currentTemplate.value?.cluster_url ||
				activeClusterURL
		)

		await fetchAvailableTemplates()
	} finally {
		await nextTick()
		isInitializing.value = false
	}
}

watch(templateModalShow, (open) => {
	initFormState(open)
})

watch(selectedCluster, (newVal, oldVal) => {
	if (!templateModalShow.value || isInitializing.value || newVal === oldVal) return
	formTemplate.template_ids = []
	fetchAvailableTemplates()
})

onMounted(() => {
	if (templateModalShow.value) {
		initFormState(true)
	}
})
</script>

<template>
	<UiDialog v-model:open="templateModalShow">
		<UiDialogContent class="max-w-xl p-6 max-h-[85vh] flex flex-col gap-4">
			<UiDialogHeader>
				<div class="flex items-center gap-3">
					<div
						class="flex items-center justify-center p-2 rounded-lg bg-sky-100 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400"
					>
						<UiIcon name="file-document" size="20px" />
					</div>
					<UiDialogTitle class="text-lg font-semibold text-foreground">
						{{ formTitle }}
					</UiDialogTitle>
				</div>
			</UiDialogHeader>

			<div class="flex-1 overflow-y-auto py-2">
				<DynamicZodForm
					ref="dynamicFormRef"
					v-model="form"
					:initial-data="templateFormMode === FormMode.UPDATE ? currentTemplate : null"
					:schema="CreateTemplateRequest"
					:hints="templateHints"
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
								placeholder="Names of Template"
								label-class="font-semibold"
								label="Name"
								required
								:error="error"
							/>
							<AppInputCluster
								v-model="selectedCluster"
								label="Cluster"
								required
								:disabled="
									templateFormMode === FormMode.UPDATE || isClusterReadonly
								"
							/>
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
								v-model="formTemplate.template_ids"
								:options="
									availableTemplates.map((item) => ({
										label: item.name,
										value: item.template_id
									}))
								"
								label="Link Templates"
								label-class="font-semibold"
								variant="outline"
								placeholder="Select Templates"
								multiple
							/>
						</div>
					</template>
				</DynamicZodForm>
			</div>

			<UiDialogFooter class="flex items-center justify-end gap-2 pt-3 border-t">
				<UiButton
					type="button"
					variant="outline"
					size="sm"
					:disabled="loading.form"
					@click="closeFormModal"
				>
					Cancel
				</UiButton>
				<UiButton type="button" size="sm" :disabled="loading.form" @click="triggerSubmit">
					<UiIcon
						v-if="loading.form"
						name="refresh"
						size="14px"
						class="animate-spin mr-1.5"
					/>
					<span>{{ isCloneMode ? 'Save Clone' : 'Save' }}</span>
				</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>

	<ModalUnlinkTemplate
		:show-modal="showUnlinkModal"
		:unlinked-templates="unlinkedTemplatesToConfirm"
		@confirm="onConfirmUnlink"
		@dismiss="showUnlinkModal = false"
	/>
</template>
