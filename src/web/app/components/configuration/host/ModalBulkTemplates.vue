<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { extractApiErrorMessage } from '@/app/helpers/api-error.helper'
import { makeClusterCompositeKey, parseClusterCompositeKey } from '@/app/helpers/cluster.helper'
import AppInputAutocomplete from '@/components/app/input/AppInputAutocomplete.vue'
import { useHostsStore } from '@/stores/hosts.store'
import { BULK_BATCH_SIZE, BULK_REQUEST_TIMEOUT_MS } from '@@/shared/constants/bulk.constant'
import type { IHost } from '@@/shared/types/host.type'
import type { ITemplateUnapplyForm } from '@@/shared/types/template.type'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'

const props = defineProps<{
	showModal: boolean
	hosts: IHost[]
}>()

const emit = defineEmits<{
	dismiss: []
	success: []
	refresh: [failedHosts: IHost[]]
}>()

const store = useHostsStore()

const activeTab = ref<'link' | 'unlink'>('link')
const selectedLinkTemplateKeys = ref<string[]>([])
const selectedUnlinkIds = ref<Record<string, boolean>>({})
const unlinkKeepItems = ref<Record<string, boolean>>({})
const loading = ref(false)
const progressText = ref('')

const clusterURLs = computed(() => {
	const urls = props.hosts
		.map((host) => host.cluster_url)
		.filter((url): url is string => Boolean(url))
	return urls.length > 0 ? [...new Set(urls)] : undefined
})

const isMultiCluster = computed(() => (clusterURLs.value?.length ?? 0) > 1)

const linkTemplateOptions = computed(() => {
	const allowedClusters = clusterURLs.value ? new Set(clusterURLs.value) : null
	return store.selection.templates
		.filter(
			(template) =>
				!allowedClusters ||
				!template.cluster_url ||
				allowedClusters.has(template.cluster_url)
		)
		.map((template) => ({
			...template,
			value: makeClusterCompositeKey(template.template_id, template.cluster_url),
			label:
				isMultiCluster.value && template.cluster_name
					? `${template.name} (${template.cluster_name})`
					: template.label || template.name
		}))
})

const attachedTemplates = computed(() => {
	const map = new Map<
		string,
		{
			key: string
			template_id: string
			name: string
			cluster_url?: string
			cluster_name?: string
		}
	>()
	props.hosts.forEach((host) => {
		host.templates?.forEach((template) => {
			if (!template.template_id) return
			const key = makeClusterCompositeKey(template.template_id, host.cluster_url)
			if (!map.has(key)) {
				map.set(key, {
					key,
					template_id: template.template_id,
					name: template.name || template.template_id,
					cluster_url: host.cluster_url,
					cluster_name: host.cluster_name
				})
			}
		})
	})
	return Array.from(map.values()).map((template) => ({
		...template,
		label:
			isMultiCluster.value && template.cluster_name
				? `${template.name} (${template.cluster_name})`
				: template.name
	}))
})

const selectedUnlinkChoices = computed(() =>
	attachedTemplates.value
		.filter((t) => selectedUnlinkIds.value[t.key])
		.map((t) => ({
			key: t.key,
			template_id: t.template_id,
			cluster_url: t.cluster_url,
			keep_items: Boolean(unlinkKeepItems.value[t.key])
		}))
)

function resetState() {
	activeTab.value = 'link'
	selectedLinkTemplateKeys.value = []
	progressText.value = ''
	const nextSelected: Record<string, boolean> = {}
	const nextKeepItems: Record<string, boolean> = {}
	attachedTemplates.value.forEach((t) => {
		nextSelected[t.key] = false
		nextKeepItems[t.key] = false
	})
	selectedUnlinkIds.value = nextSelected
	unlinkKeepItems.value = nextKeepItems
}

watch(clusterURLs, (nextUrls) => {
	if (!nextUrls || nextUrls.length === 0) return
	const allowed = new Set(nextUrls)
	selectedLinkTemplateKeys.value = selectedLinkTemplateKeys.value.filter((key) => {
		const { clusterUrl } = parseClusterCompositeKey(key)
		return !clusterUrl || allowed.has(clusterUrl)
	})
})

watch(attachedTemplates, (nextTemplates) => {
	const validKeys = new Set(nextTemplates.map((t) => t.key))
	const nextSelected: Record<string, boolean> = {}
	const nextKeepItems: Record<string, boolean> = {}
	for (const key of validKeys) {
		nextSelected[key] = Boolean(selectedUnlinkIds.value[key])
		nextKeepItems[key] = Boolean(unlinkKeepItems.value[key])
	}
	selectedUnlinkIds.value = nextSelected
	unlinkKeepItems.value = nextKeepItems
})

watch(
	() => props.showModal,
	(isOpen) => {
		if (isOpen) {
			resetState()
			void store.fetchTemplates(clusterURLs.value)
		}
	}
)

function groupHostsByCluster() {
	const groups = new Map<string, IHost[]>()
	props.hosts.forEach((host) => {
		const key = host.cluster_url ?? ''
		const list = groups.get(key) ?? []
		list.push(host)
		groups.set(key, list)
	})
	return groups
}

function onSearchTemplates(query: string) {
	void store.fetchTemplates(clusterURLs.value, query)
}

async function runClusterTemplateAction<TEntry extends { groupHosts: IHost[] }>(
	action: 'link' | 'unlink',
	entries: TEntry[],
	executeBatch: (entry: TEntry, batchHosts: IHost[]) => Promise<unknown>,
	skippedHostCount = 0
) {
	if (entries.length === 0) return
	loading.value = true
	const verb = action === 'link' ? 'link' : 'unlink'
	const actionLabel = action === 'link' ? 'Linking' : 'Unlinking'
	const totalHosts = entries.reduce((sum, entry) => sum + entry.groupHosts.length, 0)
	let processed = 0
	progressText.value = `${actionLabel} 0 / ${totalHosts}...`

	try {
		const clusterResults = await Promise.all(
			entries.map(async (entry) => {
				let succeededCount = 0
				let failedHosts: IHost[] = []
				let error: unknown = null

				for (let offset = 0; offset < entry.groupHosts.length; offset += BULK_BATCH_SIZE) {
					const batch = entry.groupHosts.slice(offset, offset + BULK_BATCH_SIZE)
					try {
						await executeBatch(entry, batch)
						succeededCount += batch.length
						processed += batch.length
						progressText.value = `${actionLabel} ${processed} / ${totalHosts}...`
					} catch (err) {
						error = err
						failedHosts = entry.groupHosts.slice(offset)
						break
					}
				}

				return { succeededCount, failedHosts, error }
			})
		)

		const totalSucceededHosts = clusterResults.reduce((sum, r) => sum + r.succeededCount, 0)
		const allFailedHosts = clusterResults.flatMap((r) => r.failedHosts)
		const firstErr = clusterResults.find((r) => r.error !== null)?.error

		if (allFailedHosts.length === 0) {
			if (action === 'link' && skippedHostCount > 0) {
				toast.warning(
					`Templates linked for ${totalSucceededHosts} host(s); ${skippedHostCount} host(s) in other cluster(s) skipped`
				)
			} else {
				toast.success(
					action === 'link'
						? 'Templates linked successfully'
						: 'Templates unlinked successfully'
				)
			}
			emit('success')
			return
		}

		const firstError = extractApiErrorMessage(firstErr, `Failed to ${verb} templates`)
		if (totalSucceededHosts > 0) {
			const skippedSuffix =
				action === 'link' && skippedHostCount > 0
					? `; ${skippedHostCount} host(s) in other cluster(s) skipped`
					: ''
			toast.warning(
				`Templates ${verb}ed for ${totalSucceededHosts} host(s); ${allFailedHosts.length} failed${skippedSuffix}: ${firstError}`
			)
			emit('refresh', allFailedHosts)
		} else {
			toast.error(firstError)
		}
	} finally {
		progressText.value = ''
		loading.value = false
	}
}

async function onSubmitLink() {
	if (selectedLinkTemplateKeys.value.length === 0 || loading.value) return
	const templateByKey = new Map(
		store.selection.templates.map((template) => [
			makeClusterCompositeKey(template.template_id, template.cluster_url),
			template
		])
	)
	const resolvedSelections = selectedLinkTemplateKeys.value.map((selectedKey) => {
		const matched = templateByKey.get(selectedKey)
		if (matched) {
			return { templateId: matched.template_id, owner: matched.cluster_url }
		}
		const parsed = parseClusterCompositeKey(selectedKey)
		return { templateId: parsed.id, owner: parsed.clusterUrl }
	})

	const entries = Array.from(groupHostsByCluster().entries())
		.map(([clusterUrl, groupHosts]) => {
			const templateIds = Array.from(
				new Set(
					resolvedSelections
						.filter((item) => !clusterUrl || !item.owner || item.owner === clusterUrl)
						.map((item) => item.templateId)
				)
			)
			return { clusterUrl, groupHosts, templateIds }
		})
		.filter((entry) => entry.templateIds.length > 0)

	if (entries.length === 0) {
		toast.warning('No selected templates belong to the target host clusters')
		return
	}

	const appliedHostCount = entries.reduce((sum, entry) => sum + entry.groupHosts.length, 0)
	const skippedHostCount = Math.max(0, props.hosts.length - appliedHostCount)

	await runClusterTemplateAction(
		'link',
		entries,
		({ clusterUrl, templateIds }, batchHosts) =>
			store.linkHostsToTemplates(
				batchHosts.map((host) => host.host_id),
				{ template_id: templateIds },
				clusterUrl ? [clusterUrl] : undefined,
				{ skipRefresh: true, suppressToasts: true, timeout: BULK_REQUEST_TIMEOUT_MS }
			),
		skippedHostCount
	)
}

async function onSubmitUnlink() {
	const choices = selectedUnlinkChoices.value
	if (choices.length === 0 || loading.value) return

	const entries = Array.from(groupHostsByCluster().entries())
		.map(([clusterUrl, groupHosts]) => {
			const pairsByHost = new Map<IHost, ITemplateUnapplyForm['unapply_list']>()
			const targetHosts: IHost[] = []

			for (const host of groupHosts) {
				const attachedIds = new Set(
					(host.templates ?? []).map((template) => template.template_id)
				)
				const pairs = choices
					.filter(
						(choice) =>
							attachedIds.has(choice.template_id) &&
							(!choice.cluster_url ||
								!host.cluster_url ||
								choice.cluster_url === host.cluster_url)
					)
					.map((choice) => ({
						host_id: host.host_id,
						template_id: choice.template_id,
						keep_items: choice.keep_items
					}))
				if (pairs.length > 0) {
					targetHosts.push(host)
					pairsByHost.set(host, pairs)
				}
			}

			return { clusterUrl, groupHosts: targetHosts, pairsByHost }
		})
		.filter((entry) => entry.groupHosts.length > 0)

	if (entries.length === 0) {
		toast.warning('No matching attached templates found for the selected hosts')
		return
	}

	await runClusterTemplateAction('unlink', entries, ({ clusterUrl, pairsByHost }, batchHosts) =>
		store.unlinkHostTemplatePairs(
			batchHosts.flatMap((host) => pairsByHost.get(host) ?? []),
			clusterUrl ? [clusterUrl] : undefined,
			{
				suppressToasts: true,
				timeout: BULK_REQUEST_TIMEOUT_MS
			}
		)
	)
}

function preventDismissWhileLoading(event: Event) {
	if (loading.value) {
		event.preventDefault()
	}
}

function toggleUnlinkSelection(templateKey: string, checked: boolean | 'indeterminate') {
	selectedUnlinkIds.value[templateKey] = checked === true
}
</script>

<template>
	<UiDialog
		:open="showModal"
		@update:open="(val: boolean) => !val && !loading && emit('dismiss')"
	>
		<UiDialogContent
			class="max-w-lg p-6 flex flex-col gap-4"
			@escape-key-down="preventDismissWhileLoading"
			@pointer-down-outside="preventDismissWhileLoading"
			@interact-outside="preventDismissWhileLoading"
		>
			<UiDialogHeader>
				<UiDialogTitle class="text-lg font-semibold text-foreground">
					Manage Templates
				</UiDialogTitle>
				<UiDialogDescription class="text-sm text-muted-foreground">
					Apply or remove templates for {{ hosts.length }} selected
					{{ hosts.length === 1 ? 'host' : 'hosts' }}.
				</UiDialogDescription>
			</UiDialogHeader>

			<UiTabs v-model="activeTab" class="w-full flex flex-col gap-4">
				<UiTabsList class="grid w-full grid-cols-2">
					<UiTabsTrigger value="link" :disabled="loading">Link Templates</UiTabsTrigger>
					<UiTabsTrigger value="unlink" :disabled="loading"
						>Unlink Templates</UiTabsTrigger
					>
				</UiTabsList>

				<UiTabsContent value="link" class="flex flex-col gap-4 mt-0">
					<div class="flex flex-col gap-2">
						<label class="text-sm font-medium text-foreground">Select Templates</label>
						<AppInputAutocomplete
							v-model="selectedLinkTemplateKeys"
							placeholder="Select Templates"
							:options="linkTemplateOptions"
							:loading="store.loading.templates"
							:disabled="loading"
							multiple
							remote
							clearable
							show-selected-badges
							class="w-full"
							@search="onSearchTemplates"
						/>
					</div>

					<UiDialogFooter class="flex flex-row gap-2 justify-end pt-3 border-t">
						<UiButton
							variant="outline"
							size="sm"
							type="button"
							:disabled="loading"
							@click="emit('dismiss')"
						>
							Cancel
						</UiButton>
						<UiButton
							data-testid="bulk-link-templates-submit"
							size="sm"
							type="button"
							:disabled="selectedLinkTemplateKeys.length === 0 || loading"
							@click="onSubmitLink"
						>
							<UiIcon
								v-if="loading"
								name="loading"
								class="w-4 h-4 mr-2 animate-spin"
							/>
							{{ loading && progressText ? progressText : 'Link Templates' }}
						</UiButton>
					</UiDialogFooter>
				</UiTabsContent>

				<UiTabsContent value="unlink" class="flex flex-col gap-4 mt-0">
					<div
						v-if="attachedTemplates.length === 0"
						class="py-6 text-center text-sm text-muted-foreground border border-dashed rounded-lg"
					>
						No templates linked to the selected hosts.
					</div>

					<div v-else class="flex flex-col gap-3 max-h-[50vh] overflow-y-auto pr-1">
						<div
							v-for="template in attachedTemplates"
							:key="template.key"
							class="p-3.5 rounded-lg border border-border bg-muted/30 flex flex-col gap-2.5"
						>
							<label class="flex items-center gap-2.5 cursor-pointer">
								<UiCheckbox
									:checked="Boolean(selectedUnlinkIds[template.key])"
									:disabled="loading"
									@update:checked="
										(val) => toggleUnlinkSelection(template.key, val)
									"
								/>
								<span class="font-medium text-sm text-foreground">
									{{ template.label }}
								</span>
							</label>

							<div
								v-if="selectedUnlinkIds[template.key]"
								class="flex flex-wrap gap-4 pl-6"
							>
								<label
									class="flex items-center gap-2 cursor-pointer text-xs text-foreground"
								>
									<input
										v-model="unlinkKeepItems[template.key]"
										type="radio"
										:name="`bulk_keep_items_${template.key}`"
										:value="false"
										:disabled="loading"
										class="text-primary focus:ring-primary"
									/>
									<span>Unlink and Clear</span>
								</label>
								<label
									class="flex items-center gap-2 cursor-pointer text-xs text-foreground"
								>
									<input
										v-model="unlinkKeepItems[template.key]"
										type="radio"
										:name="`bulk_keep_items_${template.key}`"
										:value="true"
										:disabled="loading"
										class="text-primary focus:ring-primary"
									/>
									<span>Unlink (Keep Items)</span>
								</label>
							</div>
						</div>
					</div>

					<UiDialogFooter class="flex flex-row gap-2 justify-end pt-3 border-t">
						<UiButton
							variant="outline"
							size="sm"
							type="button"
							:disabled="loading"
							@click="emit('dismiss')"
						>
							Cancel
						</UiButton>
						<UiButton
							data-testid="bulk-unlink-templates-submit"
							variant="destructive"
							size="sm"
							type="button"
							:disabled="selectedUnlinkChoices.length === 0 || loading"
							@click="onSubmitUnlink"
						>
							<UiIcon
								v-if="loading"
								name="loading"
								class="w-4 h-4 mr-2 animate-spin"
							/>
							{{ loading && progressText ? progressText : 'Unlink Templates' }}
						</UiButton>
					</UiDialogFooter>
				</UiTabsContent>
			</UiTabs>
		</UiDialogContent>
	</UiDialog>
</template>
