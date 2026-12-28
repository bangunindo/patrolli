<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Alert as UiAlert, AlertDescription as UiAlertDescription } from '@/components/ui/alert'
import { Badge as UiBadge } from '@/components/ui/badge'
import { Button as UiButton } from '@/components/ui/button'
import { Checkbox as UiCheckbox } from '@/components/ui/checkbox'
import {
	Dialog as UiDialog,
	DialogContent as UiDialogContent,
	DialogDescription as UiDialogDescription,
	DialogFooter as UiDialogFooter,
	DialogHeader as UiDialogHeader,
	DialogTitle as UiDialogTitle
} from '@/components/ui/dialog'
import {
	DropdownMenu as UiDropdownMenu,
	DropdownMenuContent as UiDropdownMenuContent,
	DropdownMenuItem as UiDropdownMenuItem,
	DropdownMenuTrigger as UiDropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import UiIcon from '@/components/ui/icon/Icon.vue'
import { ScrollArea as UiScrollArea } from '@/components/ui/scroll-area'
import {
	Select as UiSelect,
	SelectContent as UiSelectContent,
	SelectItem as UiSelectItem,
	SelectTrigger as UiSelectTrigger,
	SelectValue as UiSelectValue
} from '@/components/ui/select'
import AccessUserPicker from '@/components/pipeline/access/AccessUserPicker.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useAppStore } from '@/stores/app.store'
import { usePipelineAccessStore } from '@/stores/pipeline-access.store'
import type {
	IPipelineAccessUser,
	IPipelineMember,
	PipelineMemberRole
} from '@@/shared/types/pipeline-access.type'

const props = defineProps<{
	pipelineId: string | null
	pipelineName?: string
	clusterUrl?: string
	/** Transferring can remove the caller's access, so unsaved edits must be saved first. */
	hasUnsavedChanges?: boolean
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
	/** Fired on close with whether access changed and whether the caller lost their own. */
	closed: [hasChanges: boolean, accessLost: boolean]
}>()

const ROLE_OPTIONS: { value: PipelineMemberRole; label: string; description: string }[] = [
	{ value: 'editor', label: 'Editor', description: 'Can edit, run, and invite' },
	{ value: 'viewer', label: 'Viewer', description: 'Can only view' }
]

const store = usePipelineAccessStore()
const appStore = useAppStore()
const { confirm, confirmState } = useConfirm()

const inviteUsers = ref<IPipelineAccessUser[]>([])
const inviteRole = ref<PipelineMemberRole>('viewer')
const transferring = ref(false)
const changingRoles = ref(false)
const newOwner = ref<IPipelineAccessUser[]>([])

const busy = computed(() => store.loading.fetch || store.loading.mutate)
const transferLabel = computed(() => (store.owner ? 'Transfer ownership' : 'Assign owner'))
const totalCount = computed(() => store.memberCount + (store.owner ? 1 : 0))
const excludeIds = computed(() => {
	const ids = new Set(store.memberIds)
	if (store.owner) ids.add(store.owner.user_id)
	return ids
})
const ownerIds = computed(() => new Set(store.owner ? [store.owner.user_id] : []))
const selectedMembers = computed(() =>
	store.members.filter((m) => store.selectedIds.includes(m.user_id))
)
const ownerSubLabel = computed(() => {
	const owner = store.owner
	if (!owner) return ''
	// The store uses the ID as the username when the owner lookup fails.
	const username = owner.username !== owner.user_id ? `@${owner.username}` : ''
	return [username, owner.email].filter(Boolean).join(' · ')
})
const allSelected = computed<boolean | 'indeterminate'>(() => {
	if (store.selectedCount === 0) return false
	return store.selectedCount === store.memberCount ? true : 'indeterminate'
})

watch(
	() => [open.value, props.pipelineId] as const,
	([isOpen, id], previous) => {
		if (isOpen && id) {
			inviteUsers.value = []
			inviteRole.value = 'viewer'
			closeTransfer()
			void store.open(id, props.clusterUrl)
		} else if (!isOpen && previous?.[0]) {
			emit('closed', store.hasChanges, store.accessLost)
			store.reset()
		}
	},
	{ immediate: true }
)

// Waits for the confirm dialog, because leaving the builder may open its own, and for the
// role change result, because closing clears the error it shows.
watch(
	() => store.accessLost && store.hasChanges && !confirmState.open && !changingRoles.value,
	(lost) => {
		if (lost) open.value = false
	}
)

watch(
	() => store.access !== null && !store.canTransfer,
	(denied) => {
		if (denied) closeTransfer()
	}
)

function roleLabel(role: PipelineMemberRole) {
	return ROLE_OPTIONS.find((o) => o.value === role)?.label ?? role
}

function userLabel(user: IPipelineAccessUser) {
	return user.display_name || user.username
}

function plural(count: number, word: string) {
	return `${count} ${word}${count === 1 ? '' : 's'}`
}

function notifyResult(
	ok: boolean,
	users: IPipelineAccessUser[],
	successTitle: string,
	successMessage: string
) {
	if (ok) {
		appStore.showSuccess(successTitle, successMessage)
		return
	}
	const message = store.error || 'Request failed'
	const rejected = users.find((u) => u.user_id === store.errorUserId)
	appStore.showError('Pipeline Access', rejected ? `${userLabel(rejected)}: ${message}` : message)
}

function formatNames(users: IPipelineAccessUser[], max = 3) {
	const names = users.slice(0, max).map(userLabel).join(', ')
	return users.length > max ? `${names} and ${users.length - max} more` : names
}

function onInvite() {
	const users = [...inviteUsers.value]
	if (users.length === 0) return
	const role = inviteRole.value
	const roleOption = ROLE_OPTIONS.find((o) => o.value === role)
	void confirm({
		title: users.length === 1 ? 'Invite User' : 'Invite Users',
		badge: 'Invite',
		badgeTone: 'info',
		description: `Invite ${formatNames(users)} as ${roleLabel(role)} to "${props.pipelineName || 'this pipeline'}"?\n${roleLabel(role)}s ${roleOption?.description.toLowerCase() ?? ''}.`,
		confirmText: 'Invite',
		confirmLoadingText: 'Inviting...',
		confirmVariant: 'default',
		cancelText: 'Cancel',
		onConfirm: async () => {
			const ok = await store.inviteMembers(
				users.map((u) => u.user_id),
				role
			)
			notifyResult(
				ok,
				users,
				'Users Invited',
				`${plural(users.length, 'user')} invited as ${roleLabel(role)}`
			)
			if (ok) inviteUsers.value = []
			return ok
		}
	})
}

async function changeRoles(
	members: IPipelineMember[],
	role: PipelineMemberRole,
	successTitle: string,
	successMessage: string
) {
	changingRoles.value = true
	const ok = await store.updateMemberRoles(
		members.map((m) => m.user_id),
		role
	)
	notifyResult(ok, members, successTitle, successMessage)
	changingRoles.value = false
	return ok
}

async function onChangeRole(member: IPipelineMember, role: PipelineMemberRole) {
	if (member.role === role) return
	await changeRoles(
		[member],
		role,
		'Role Updated',
		`${userLabel(member)} is now ${roleLabel(role)}`
	)
}

async function onBulkChangeRole(role: PipelineMemberRole) {
	const members = selectedMembers.value
	const ok = await changeRoles(
		members,
		role,
		'Roles Updated',
		`${plural(members.length, 'member')} changed to ${roleLabel(role)}`
	)
	if (ok) store.clearSelection()
}

function promptRemove(members: IPipelineMember[]) {
	if (members.length === 0) return
	const single = members.length === 1 ? members[0] : null
	void confirm({
		title: single ? 'Remove Member' : 'Remove Members',
		badge: 'Remove',
		badgeTone: 'destructive',
		description: single
			? `Remove "${userLabel(single)}" from "${props.pipelineName || 'this pipeline'}"?\nThey will lose access to this pipeline.`
			: `Remove ${plural(members.length, 'member')} from "${props.pipelineName || 'this pipeline'}"?\nThey will lose access to this pipeline.`,
		confirmText: 'Remove',
		confirmLoadingText: 'Removing...',
		confirmVariant: 'destructive',
		cancelText: 'Cancel',
		onConfirm: async () => {
			const ok = await store.removeMembers(members.map((m) => m.user_id))
			notifyResult(
				ok,
				members,
				'Members Removed',
				`${plural(members.length, 'member')} removed`
			)
			return ok
		}
	})
}

function closeTransfer() {
	newOwner.value = []
	transferring.value = false
}

function onTransfer() {
	const user = newOwner.value[0]
	if (!user) return
	const previous = store.owner
	const pipeline = props.pipelineName || 'this pipeline'
	void confirm({
		title: previous ? 'Transfer Ownership' : 'Assign Owner',
		badge: 'Owner',
		badgeTone: 'warning',
		description: previous
			? `Transfer "${pipeline}" from ${userLabel(previous)} to ${userLabel(user)}?\n${userLabel(previous)} will lose access unless their role covers all pipelines. Only the new owner or an administrator can undo this.`
			: `Make ${userLabel(user)} the owner of "${pipeline}"?`,
		confirmText: previous ? 'Transfer' : 'Assign',
		confirmLoadingText: previous ? 'Transferring...' : 'Assigning...',
		confirmVariant: previous ? 'destructive' : 'default',
		cancelText: 'Cancel',
		onConfirm: async () => {
			const ok = await store.transferOwnership(user.user_id)
			notifyResult(
				ok,
				[user],
				previous ? 'Ownership Transferred' : 'Owner Assigned',
				`${userLabel(user)} now owns "${pipeline}"`
			)
			if (ok) {
				inviteUsers.value = inviteUsers.value.filter((u) => u.user_id !== user.user_id)
				closeTransfer()
			}
			// Retrying cannot work once the pipeline is hidden from the caller.
			if (store.accessLost) open.value = false
			return ok || store.accessLost
		}
	})
}

function onToggleAll(value: boolean | 'indeterminate') {
	store.setSelected(value === true ? store.members.map((m) => m.user_id) : [])
}
</script>

<template>
	<UiDialog v-model:open="open">
		<UiDialogContent
			class="sm:max-w-[560px] p-0 gap-0 grid-cols-[minmax(0,1fr)] [&>button:last-child]:top-[11px] [&>button:last-child]:flex [&>button:last-child]:size-6 [&>button:last-child]:items-center [&>button:last-child]:justify-center"
			data-testid="pipeline-access-modal"
		>
			<UiDialogHeader
				class="px-4 py-3 border-b border-border flex-row items-center gap-2 space-y-0 pr-10"
			>
				<UiDialogTitle class="text-xs font-semibold text-foreground">
					Manage Access
				</UiDialogTitle>
				<UiBadge
					v-if="store.access"
					variant="secondary"
					class="px-2 py-0.5 text-[10px] font-medium bg-accent text-accent-foreground"
				>
					{{ plural(totalCount, 'Member') }}
				</UiBadge>
				<span
					v-if="pipelineName"
					class="text-[11px] text-muted-foreground truncate min-w-0"
					:title="pipelineName"
				>
					· {{ pipelineName }}
				</span>
				<UiDialogDescription class="sr-only">
					View and manage who can access this pipeline
				</UiDialogDescription>
			</UiDialogHeader>

			<!-- Invite + bulk actions -->
			<!-- Hidden instead of removed, because the picker holds the names of the picked users. -->
			<div
				v-show="store.canInvite"
				class="p-3 border-b border-border flex flex-col gap-2 bg-muted/40"
			>
				<div
					v-if="transferring"
					class="flex items-start gap-2"
					data-testid="access-transfer-form"
				>
					<AccessUserPicker
						v-model="newOwner"
						:cluster-url="clusterUrl"
						:exclude-ids="ownerIds"
						:disabled="busy"
						single
					/>
					<UiButton
						variant="outline"
						size="xs"
						class="h-9 shrink-0"
						:disabled="busy"
						@click="closeTransfer"
					>
						Cancel
					</UiButton>
					<UiButton
						size="xs"
						class="h-9 shrink-0"
						:disabled="busy || newOwner.length === 0"
						data-testid="access-transfer-submit"
						@click="onTransfer"
					>
						{{ store.owner ? 'Transfer' : 'Assign' }}
					</UiButton>
				</div>
				<div v-show="!transferring" class="flex items-start gap-2">
					<AccessUserPicker
						v-model="inviteUsers"
						:cluster-url="clusterUrl"
						:exclude-ids="excludeIds"
						:disabled="busy"
					/>
					<UiSelect v-model="inviteRole" :disabled="busy">
						<UiSelectTrigger
							class="h-9 w-[96px] text-xs"
							aria-label="Role for invited users"
						>
							<UiSelectValue />
						</UiSelectTrigger>
						<UiSelectContent>
							<UiSelectItem
								v-for="option in ROLE_OPTIONS"
								:key="option.value"
								:value="option.value"
								class="text-xs"
							>
								{{ option.label }}
							</UiSelectItem>
						</UiSelectContent>
					</UiSelect>
					<UiButton
						size="xs"
						class="h-9 shrink-0"
						:disabled="busy || inviteUsers.length === 0"
						data-testid="access-invite-button"
						@click="onInvite"
					>
						{{ inviteUsers.length ? `Invite (${inviteUsers.length})` : 'Invite' }}
					</UiButton>
				</div>

				<div
					v-if="store.selectedCount > 0"
					class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-accent/50 border border-primary/30"
					data-testid="access-bulk-bar"
				>
					<span class="text-[11px] font-semibold text-accent-foreground">
						{{ plural(store.selectedCount, 'member') }} selected
					</span>
					<div class="flex items-center gap-1.5">
						<UiButton
							variant="outline"
							size="xs"
							class="h-7"
							:disabled="busy"
							@click="store.clearSelection()"
						>
							Unselect all
						</UiButton>
						<UiDropdownMenu>
							<UiDropdownMenuTrigger as-child>
								<UiButton
									variant="outline"
									size="xs"
									class="h-7 gap-1 border-primary text-primary hover:bg-accent hover:text-accent-foreground"
									:disabled="busy"
								>
									Change Role
									<UiIcon name="chevron-down" size="14px" />
								</UiButton>
							</UiDropdownMenuTrigger>
							<UiDropdownMenuContent align="end" class="w-48">
								<UiDropdownMenuItem
									v-for="option in ROLE_OPTIONS"
									:key="option.value"
									class="cursor-pointer flex-col items-start gap-0"
									@click="onBulkChangeRole(option.value)"
								>
									<span class="text-xs font-medium">{{ option.label }}</span>
									<span class="text-[10px] text-muted-foreground">
										{{ option.description }}
									</span>
								</UiDropdownMenuItem>
							</UiDropdownMenuContent>
						</UiDropdownMenu>
						<UiButton
							variant="destructive"
							size="xs"
							class="h-7"
							:disabled="busy"
							@click="promptRemove(selectedMembers)"
						>
							Remove
						</UiButton>
					</div>
				</div>
			</div>

			<!-- Member list -->
			<UiScrollArea class="max-h-[340px] min-h-[160px]">
				<div
					v-if="store.loading.fetch && !store.access"
					class="py-10 text-center text-xs text-muted-foreground"
				>
					Loading members...
				</div>

				<div v-else-if="!store.access && store.error" class="p-3">
					<UiAlert
						variant="destructive"
						class="py-2 px-3 flex items-center justify-between gap-2"
					>
						<UiAlertDescription class="text-[11px] font-medium">
							{{ store.error }}
						</UiAlertDescription>
						<UiButton variant="outline" size="xs" @click="store.fetchAccess()">
							Retry
						</UiButton>
					</UiAlert>
				</div>

				<template v-else-if="store.access">
					<div
						class="h-8 flex items-center gap-2.5 px-4 bg-muted/50 border-b border-border text-[10px] font-semibold tracking-wider text-muted-foreground uppercase"
					>
						<UiCheckbox
							v-if="store.canManageInvitations"
							:model-value="allSelected"
							:disabled="busy || store.memberCount === 0"
							aria-label="Select all members"
							@update:model-value="onToggleAll"
						/>
						<span class="flex-1">User</span>
						<span class="w-[96px]">Role</span>
						<span v-if="store.canManageInvitations" class="w-7" />
					</div>

					<div class="p-1">
						<div
							data-testid="access-owner-row"
							class="h-11 flex items-center gap-2.5 px-3 border-b border-border/50"
						>
							<span v-if="store.canManageInvitations" class="w-4 shrink-0" />
							<div class="flex-1 min-w-0 flex flex-col">
								<span
									class="text-xs font-semibold truncate"
									:class="
										store.owner ? 'text-foreground' : 'text-muted-foreground'
									"
								>
									{{ store.owner ? userLabel(store.owner) : 'No owner' }}
								</span>
								<span
									v-if="ownerSubLabel"
									class="text-[10px] text-muted-foreground truncate"
								>
									{{ ownerSubLabel }}
								</span>
							</div>
							<span class="w-[96px]">
								<UiBadge
									variant="secondary"
									class="px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
								>
									Owner
								</UiBadge>
							</span>
							<UiButton
								v-if="store.canTransfer"
								variant="ghost"
								size="icon"
								class="h-7 w-7 text-muted-foreground hover:text-primary"
								:disabled="busy || hasUnsavedChanges"
								:title="
									hasUnsavedChanges
										? 'Save your changes before transferring ownership'
										: transferLabel
								"
								:aria-label="transferLabel"
								data-testid="access-transfer-button"
								@click="transferring = true"
							>
								<UiIcon name="account-switch-outline" size="16px" />
							</UiButton>
						</div>

						<div
							v-for="member in store.members"
							:key="member.user_id"
							class="h-11 flex items-center gap-2.5 px-3 rounded-md border-b border-border/50 last:border-b-0 transition-colors"
							:class="
								store.selectedIds.includes(member.user_id)
									? 'bg-accent/50'
									: 'hover:bg-muted/60'
							"
							data-testid="access-member-row"
						>
							<UiCheckbox
								v-if="store.canManageInvitations"
								:model-value="store.selectedIds.includes(member.user_id)"
								:disabled="busy"
								:aria-label="`Select ${member.username}`"
								@update:model-value="
									(v) => store.toggleSelected(member.user_id, v === true)
								"
							/>
							<div class="flex-1 min-w-0 flex flex-col">
								<span class="text-xs font-semibold text-foreground truncate">
									{{ userLabel(member) }}
								</span>
								<span class="text-[10px] text-muted-foreground truncate">
									@{{ member.username }}
								</span>
							</div>

							<UiSelect
								v-if="store.canManageInvitations"
								:model-value="member.role"
								:disabled="busy"
								@update:model-value="
									(v) => onChangeRole(member, v as PipelineMemberRole)
								"
							>
								<UiSelectTrigger
									class="h-7 w-[96px] text-xs"
									:aria-label="`Role for ${member.username}`"
								>
									<UiSelectValue />
								</UiSelectTrigger>
								<UiSelectContent>
									<UiSelectItem
										v-for="option in ROLE_OPTIONS"
										:key="option.value"
										:value="option.value"
										class="text-xs"
									>
										{{ option.label }}
									</UiSelectItem>
								</UiSelectContent>
							</UiSelect>
							<span v-else class="w-[96px] text-xs text-foreground/80">
								{{ roleLabel(member.role) }}
							</span>

							<UiButton
								v-if="store.canManageInvitations"
								variant="ghost"
								size="icon"
								class="h-7 w-7 text-muted-foreground hover:text-destructive"
								:disabled="busy"
								:aria-label="`Remove ${member.username}`"
								@click="promptRemove([member])"
							>
								<UiIcon name="delete-outline" size="16px" />
							</UiButton>
						</div>

						<div
							v-if="store.memberCount === 0"
							class="py-8 px-6 text-center flex flex-col items-center gap-1"
						>
							<UiIcon
								name="account-multiple-outline"
								size="24px"
								class="text-muted-foreground"
							/>
							<span class="text-xs font-medium text-foreground">
								{{
									store.owner
										? 'Only the owner has access'
										: 'No owner or members'
								}}
							</span>
							<span v-if="store.canInvite" class="text-[11px] text-muted-foreground">
								Search for users above to share this pipeline.
							</span>
						</div>
					</div>
				</template>
			</UiScrollArea>

			<UiDialogFooter
				class="sm:justify-between items-center gap-3 px-4 py-3 border-t border-border bg-muted/40"
			>
				<span class="text-[10px] text-muted-foreground">
					{{
						store.canInvite
							? 'Editors can edit and invite · Viewers can only view'
							: 'You can view who has access to this pipeline'
					}}
				</span>
				<UiButton variant="outline" size="xs" @click="open = false">Close</UiButton>
			</UiDialogFooter>
		</UiDialogContent>
	</UiDialog>
</template>
