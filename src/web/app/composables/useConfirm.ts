// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { ConfirmResult, IConfirmOptions } from '@@/shared/types/confirm.type'
import { reactive, readonly } from 'vue'

interface IConfirmState {
	open: boolean
	loading: boolean
	activeAction: 'confirm' | 'secondary' | null
	options: IConfirmOptions | null
}

// Keep modal state outside appStore so pinia-plugin-persistedstate never serializes callbacks.
const state = reactive<IConfirmState>({
	open: false,
	loading: false,
	activeAction: null,
	options: null
})

let pendingResolver: ((result: ConfirmResult) => void) | null = null

const finish = (result: ConfirmResult) => {
	state.open = false
	state.loading = false
	state.activeAction = null
	state.options = null
	const resolver = pendingResolver
	pendingResolver = null
	resolver?.(result)
}

const runAction = async (action: 'confirm' | 'secondary') => {
	if (!state.open || state.loading) return

	const callback = action === 'confirm' ? state.options?.onConfirm : state.options?.onSecondary
	if (!callback) {
		finish(action)
		return
	}

	state.loading = true
	state.activeAction = action
	try {
		const res = await callback()
		if (res === false) {
			state.loading = false
			state.activeAction = null
			return
		}
		finish(action)
	} catch {
		state.loading = false
		state.activeAction = null
	}
}

const handleCancel = () => {
	if (!state.open || state.loading) return
	finish('cancel')
}

const confirm = (options: IConfirmOptions): Promise<ConfirmResult> => {
	if (state.loading) {
		return Promise.resolve('cancel')
	}

	if (state.open && pendingResolver) {
		const prevResolver = pendingResolver
		pendingResolver = null
		prevResolver('cancel')
	}

	state.options = { ...options }
	state.loading = false
	state.activeAction = null
	state.open = true

	return new Promise<ConfirmResult>((resolve) => {
		pendingResolver = resolve
	})
}

export const resetConfirmState = () => {
	state.open = false
	state.loading = false
	state.activeAction = null
	state.options = null
	const resolver = pendingResolver
	pendingResolver = null
	resolver?.('cancel')
}

const setConfirmLoadingText = (text: string) => {
	if (state.options) {
		state.options.confirmLoadingText = text
	}
}

export function useConfirm() {
	return {
		confirm,
		closeConfirm: handleCancel,
		setConfirmLoadingText,
		confirmState: readonly(state),
		handleConfirm: () => runAction('confirm'),
		handleSecondary: () => runAction('secondary'),
		handleCancel
	}
}
