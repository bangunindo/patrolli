// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import { FormMode } from '@@/shared/types/app.type'
import type { IProcessor } from '@@/shared/types/processor.type'

export const useProcessorStore = defineStore(
	'processor',
	() => {
		const currentProcessor = ref<IProcessor | null>(null)
		const loading = reactive({
			form: false
		})

		const processorModalShow = ref<boolean>(false)
		const processorFormMode = ref<FormMode>(FormMode.ADD)
		const customSubmitHandler = ref<((payload: any) => Promise<any> | any) | null>(null)
		const lockedCluster = ref<string | null>(null)
		const toggleProcessorModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			processor: IProcessor | null = null,
			customHandler: ((payload: any) => Promise<any> | any) | null = null,
			options?: {
				lockedCluster?: string | null
			}
		) => {
			processorModalShow.value = value
			processorFormMode.value = formMode
			currentProcessor.value = processor
			customSubmitHandler.value = value ? customHandler : null
			lockedCluster.value = value ? options?.lockedCluster || null : null
			loading.form = false
		}

		return {
			currentProcessor,
			loading,
			processorModalShow,
			processorFormMode,
			customSubmitHandler,
			lockedCluster,
			toggleProcessorModalForm
		}
	},
	{ persist: false }
)
