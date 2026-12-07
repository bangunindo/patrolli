// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { reactive, ref } from 'vue'

import { defineStore } from 'pinia'

import sinksApi from '@/app/api/sinks.api'

import { FormMode } from '@@/shared/types/app.type'
import type { IItemSelect } from '@@/shared/types/item.type'
import type { IProcessorSelect } from '@@/shared/types/processor.type'
import {
	SinkChanelCompression,
	SinkChanelType,
	SinkConfigType,
	type ISink,
	type ISinkForm,
	type ISinkListParams,
	type ISinks
} from '@@/shared/types/sink.type'

export const useSinksStore = defineStore(
	'sinks',
	() => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})
		const filter = reactive<ISinkListParams>({
			name: undefined,
			adm_status: undefined,
			labels: undefined,
			limit: pagination.rows,
			offset: (pagination.currentPage - 1) * pagination.rows,
			order_by: undefined,
			order_dir: undefined,
			types: undefined
		})
		const sinks = ref<ISinks[]>([])
		const currentSink = ref<ISink | null>(null)
		const loading = reactive({
			table: false,
			form: false
		})
		const error = ref<string | null>(null)
		const selection = reactive<{
			types?: any[]
			compressions?: any[]
			channelTypes?: any[]
			items?: IItemSelect[]
			processors?: IProcessorSelect[]
		}>({
			types: Object.entries(SinkConfigType).map(([key, value]) => ({
				label: key.replaceAll('_', ' '),
				value: value
			})),
			compressions: Object.entries(SinkChanelCompression).map(([key, value]) => ({
				label: key,
				value: value
			})),
			channelTypes: Object.entries(SinkChanelType).map(([key, value]) => ({
				label: key,
				value: value
			})),
			items: undefined,
			processors: undefined
		})

		let tableRequestId = 0
		let activeClusterURLs: string[] | undefined = undefined

		const resetFilter = () => {
			tableRequestId++
			activeClusterURLs = undefined
			filter.name = undefined
			filter.adm_status = undefined
			filter.labels = undefined
			filter.order_by = undefined
			filter.order_dir = undefined
			filter.types = undefined
			filter.limit = 10
			filter.offset = 0
			pagination.rows = 10
			pagination.currentPage = 1
			loading.table = false
		}

		const fetchSinks = async (clusterURLs?: string[]) => {
			const requestId = ++tableRequestId
			activeClusterURLs = clusterURLs ? [...clusterURLs] : undefined
			loading.table = true
			error.value = null

			try {
				const response = await sinksApi.getSinks(filter, clusterURLs)
				if (requestId !== tableRequestId) return
				if (response?.success) {
					sinks.value = response.data.sinks
					pagination.totalRecords = response.data.total ?? 0
				}
			} catch (err: any) {
				if (requestId !== tableRequestId) return
				error.value = err.message || 'Failed to fetch sinks'
			} finally {
				if (requestId === tableRequestId) {
					loading.table = false
				}
			}
		}

		const fetchSinkById = async (id: string, clusterURLs?: string[]) => {
			loading.table = true
			error.value = null

			try {
				const response = await sinksApi.getSinkById(id, clusterURLs)
				if (response?.success) {
					currentSink.value = response.data ?? null
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch sinks'
			} finally {
				loading.table = false
			}
		}

		const createSink = async (payload: ISinkForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await sinksApi.createSink(payload, clusterURLs)
				if (response && response.success) {
					await fetchSinks(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to create sink'
				throw err
			} finally {
				loading.form = false
			}
		}

		const updateSink = async (sinkId: string, payload: ISinkForm, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await sinksApi.updateSink(sinkId, payload, clusterURLs)
				if (response && response.success) {
					await fetchSinks(activeClusterURLs)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to update sink'
				throw err
			} finally {
				loading.form = false
			}
		}

		const deleteSink = async (sinkId: string, clusterURLs?: string[]) => {
			loading.form = true
			error.value = null
			try {
				const response = await sinksApi.deleteSink(sinkId, clusterURLs)
				if (response && response.success) {
					sinks.value = sinks.value.filter((h) => h.sink_id !== sinkId)
					return response
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to delete sink'
				throw err
			} finally {
				loading.form = false
			}
		}

		const sinkModalShow = ref<boolean>(false)
		const sinkFormMode = ref<FormMode>(FormMode.ADD)
		const toggleSinkModalForm = (
			value: boolean,
			formMode: FormMode = FormMode.ADD,
			sink: ISink | null = null
		) => {
			sinkModalShow.value = value
			sinkFormMode.value = formMode
			currentSink.value = sink
		}

		const setDetailCanvas = async (payload) => {
			sinkFormMode.value = FormMode.UPDATE

			try {
				const response = await sinksApi.getSinkById(payload.sink_id)

				if (response?.success) {
					currentSink.value = response.data ?? null
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch hosts'
			} finally {
				loading.table = false
			}
		}

		return {
			pagination,
			filter,
			sinks,
			currentSink,
			loading,
			error,

			selection,
			resetFilter,
			fetchSinks,
			fetchSinkById,
			createSink,
			updateSink,
			deleteSink,

			sinkModalShow,
			sinkFormMode,
			toggleSinkModalForm,
			setDetailCanvas
		}
	},
	{ persist: false }
)
