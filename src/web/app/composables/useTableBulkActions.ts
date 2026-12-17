// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { ref } from 'vue'
import { toast } from 'vue-sonner'
import type { IBulkEntityActionProgress, IBulkEntityActionResult } from '@/app/helpers/bulk.helper'
import { useConfirm } from '@/composables/useConfirm'
import {
	useTableBulkSelection,
	type IUseTableBulkSelectionOptions
} from '@/composables/useTableBulkSelection'
import type { TAdmStatus } from '@@/shared/types/api.type'

export interface IUseTableBulkActionsPaginationClamp {
	fetchPage: () => Promise<unknown>
	hasError: () => boolean
	pagination: { currentPage: number; rows: number; totalRecords: number }
	setOffset: (offset: number) => void
	syncUrl: () => void
}

export interface IUseTableBulkActionsOptions<T> extends IUseTableBulkSelectionOptions<T> {
	singularLabel: string
	pluralLabel: string
	deleteTitle?: string
	statusLabels?: { active: string; inactive: string }
	updateStatus?: (
		items: T[],
		status: TAdmStatus,
		onProgress: (progress: IBulkEntityActionProgress) => void
	) => Promise<IBulkEntityActionResult<T>>
	deleteItems: (
		items: T[],
		onProgress: (progress: IBulkEntityActionProgress) => void
	) => Promise<IBulkEntityActionResult<T>>
	paginationClamp?: IUseTableBulkActionsPaginationClamp
	onRefetch?: () => Promise<void>
}

export function useTableBulkActions<T>(options: IUseTableBulkActionsOptions<T>) {
	const selection = useTableBulkSelection<T>({
		items: options.items,
		totalRecords: options.totalRecords,
		getKey: options.getKey,
		fetchAllMatching: options.fetchAllMatching
	})

	const { confirm, setConfirmLoadingText } = useConfirm()

	const showBulkStatusModal = ref<boolean>(false)
	const bulkActionLoading = ref<boolean>(false)
	const bulkStatusProgressText = ref<string>('')

	async function refetchAndClampPage() {
		if (options.onRefetch) {
			await options.onRefetch()
			return
		}
		if (!options.paginationClamp) return

		const { fetchPage, hasError, pagination, setOffset, syncUrl } = options.paginationClamp
		await fetchPage()
		if (!hasError() && options.items().length === 0 && pagination.currentPage > 1) {
			const total = pagination.totalRecords
			const rows = Math.max(1, pagination.rows)
			const lastPage = total > 0 ? Math.max(1, Math.ceil(total / rows)) : 1
			pagination.currentPage = lastPage
			setOffset((lastPage - 1) * pagination.rows)
			syncUrl()
			if (total > 0) {
				await fetchPage()
			}
		}
	}

	async function handleBulkActionOutcome(
		result: IBulkEntityActionResult<T>,
		messages: {
			success: (count: number) => string
			partial: (succeededCount: number, failedCount: number, firstError?: string) => string
			failure: (failedCount: number, firstError?: string) => string
		},
		onClose?: () => void
	) {
		const { succeeded, failed } = result
		if (failed.length === 0) {
			onClose?.()
			selection.clearSelection()
			if (succeeded.length > 0) {
				await refetchAndClampPage()
			}
			toast.success(messages.success(succeeded.length))
		} else if (succeeded.length > 0) {
			onClose?.()
			selection.narrowToItems(failed.map((f) => f.item))
			await refetchAndClampPage()
			toast.warning(messages.partial(succeeded.length, failed.length, failed[0]?.error))
		} else {
			toast.error(messages.failure(failed.length, failed[0]?.error))
		}
	}

	async function onConfirmBulkStatus(status: TAdmStatus) {
		if (
			!options.updateStatus ||
			selection.effectiveSelectedCount.value === 0 ||
			bulkActionLoading.value
		) {
			return
		}
		bulkActionLoading.value = true
		try {
			const targets = await selection.resolveTargets()
			if (targets.length === 0) {
				showBulkStatusModal.value = false
				selection.clearSelection()
				toast.warning(`No matching ${options.pluralLabel} found to update`)
				return
			}

			bulkStatusProgressText.value = `Updating 0 / ${targets.length}...`
			const result = await options.updateStatus(targets, status, ({ processed, total }) => {
				bulkStatusProgressText.value = `Updating ${processed} / ${total}...`
			})

			const statusLabel =
				status === 1
					? (options.statusLabels?.active ?? 'Active')
					: (options.statusLabels?.inactive ?? 'Inactive')

			await handleBulkActionOutcome(
				result,
				{
					success: (count) =>
						`Updated status to ${statusLabel} for ${count} ${options.singularLabel}(s)`,
					partial: (succeededCount, failedCount, firstError) =>
						firstError
							? `Updated ${succeededCount} ${options.singularLabel}(s) to ${statusLabel}; ${failedCount} failed: ${firstError}`
							: `Updated ${succeededCount} ${options.singularLabel}(s) to ${statusLabel}; ${failedCount} failed`,
					failure: (failedCount, firstError) =>
						firstError
							? `Failed to update status for ${failedCount} ${options.singularLabel}(s): ${firstError}`
							: `Failed to update status for ${failedCount} ${options.singularLabel}(s)`
				},
				() => {
					showBulkStatusModal.value = false
				}
			)
		} catch (error: any) {
			toast.error(error?.message || `Failed to update ${options.singularLabel} status`)
		} finally {
			bulkStatusProgressText.value = ''
			bulkActionLoading.value = false
		}
	}

	function onBulkDelete() {
		const count = selection.effectiveSelectedCount.value
		if (count === 0 || bulkActionLoading.value) return

		const title =
			options.deleteTitle ??
			`Delete ${options.pluralLabel.replace(/\b\w/g, (c) => c.toUpperCase())}`

		void confirm({
			title,
			badge: 'Delete',
			badgeTone: 'destructive',
			description: `Are you sure you want to delete ${count} selected ${count === 1 ? options.singularLabel : options.pluralLabel}?\nThis action cannot be undone.`,
			confirmText: 'Delete',
			cancelText: 'Cancel',
			confirmVariant: 'destructive',
			onConfirm: async () => {
				bulkActionLoading.value = true
				try {
					const targets = await selection.resolveTargets()
					if (targets.length === 0) {
						selection.clearSelection()
						toast.warning(`No matching ${options.pluralLabel} found to delete`)
						return
					}

					setConfirmLoadingText(`Deleting 0 / ${targets.length}...`)
					const result = await options.deleteItems(targets, ({ processed, total }) => {
						setConfirmLoadingText(`Deleting ${processed} / ${total}...`)
					})
					await handleBulkActionOutcome(result, {
						success: (deletedCount) =>
							`Deleted ${deletedCount} ${options.singularLabel}(s)`,
						partial: (succeededCount, failedCount, firstError) =>
							firstError
								? `Deleted ${succeededCount} ${options.singularLabel}(s); ${failedCount} failed: ${firstError}`
								: `Deleted ${succeededCount} ${options.singularLabel}(s); ${failedCount} failed`,
						failure: (failedCount, firstError) =>
							firstError
								? `Failed to delete ${failedCount} ${options.singularLabel}(s): ${firstError}`
								: `Failed to delete ${failedCount} ${options.singularLabel}(s)`
					})
				} catch (error: any) {
					toast.error(error?.message || `Failed to delete ${options.pluralLabel}`)
				} finally {
					bulkActionLoading.value = false
				}
			}
		})
	}

	return {
		...selection,
		showBulkStatusModal,
		bulkActionLoading,
		bulkStatusProgressText,
		refetchAndClampPage,
		onConfirmBulkStatus,
		onBulkDelete
	}
}
