// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { useConfirm } from '@/composables/useConfirm'

/** Confirms leaving a read-only detail modal for the edit form of the same resource. */
export function useEditConfirm(resourceLabel: string) {
	const { confirm } = useConfirm()

	const confirmEdit = async (name?: string | null): Promise<boolean> => {
		const result = await confirm({
			title: `Edit ${resourceLabel}`,
			badge: 'Edit',
			badgeTone: 'info',
			description: `Do you want to edit this ${resourceLabel.toLowerCase()}?\n${resourceLabel}: ${name || '-'}\nThe detail view will be closed and the edit form will open.`,
			confirmText: 'Edit',
			cancelText: 'Cancel'
		})
		return result === 'confirm'
	}

	return { confirmEdit }
}
