// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

export type ConfirmResult = 'confirm' | 'secondary' | 'cancel'

export type ConfirmButtonVariant = 'default' | 'destructive' | 'outline' | 'destructive-outline'

export type ConfirmBadgeTone = 'info' | 'destructive' | 'warning' | 'neutral'

export interface IConfirmDescriptionSegment {
	text: string
	strong?: boolean
}

export interface IConfirmOptions {
	title: string
	description?: string | IConfirmDescriptionSegment[]
	badge?: string
	badgeTone?: ConfirmBadgeTone
	confirmText?: string
	confirmLoadingText?: string
	confirmVariant?: ConfirmButtonVariant
	cancelText?: string
	secondaryText?: string
	secondaryVariant?: ConfirmButtonVariant
	onConfirm?: () => void | boolean | Promise<void | boolean>
	onSecondary?: () => void | boolean | Promise<void | boolean>
}
