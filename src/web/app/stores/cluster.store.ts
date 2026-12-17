// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import nodesApi from '@/app/api/nodes.api'
import { type IClusterNode, type IClusterNodeLinks } from '@@/shared/types/cluster.type'
import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

export const useClusterStore = defineStore(
	'cluster',
	() => {
		const nodes = ref<IClusterNode[]>([])
		const nodeLinks = ref<IClusterNodeLinks[]>([])
		const loading = reactive({
			table: false
		})
		const loadingLinks = reactive({
			table: false
		})
		const error = ref<string | null>(null)
		const modalShow = ref<boolean>(false)
		const modalLinkHealthShow = ref<boolean>(false)
		const selectedNodeId = ref<string | null>(null)

		const fetchNodes = async () => {
			loading.table = true
			error.value = null
			try {
				const response = await nodesApi.getNodes()
				if (response?.success && response.data?.nodes) {
					nodes.value = response.data.nodes
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch nodes'
			} finally {
				loading.table = false
			}
		}

		const fetchNodeLinks = async (nodeId: string) => {
			loadingLinks.table = true
			error.value = null
			try {
				const response = await nodesApi.getNodeLinks(nodeId)
				if (response?.success && response.data?.data) {
					nodeLinks.value = response.data.data
				}
			} catch (err: any) {
				error.value = err.message || 'Failed to fetch node links'
			} finally {
				loadingLinks.table = false
			}
		}

		const toggleModalForm = (value: boolean) => {
			modalShow.value = value
		}

		const toggleModalLinkHealth = (nodeId: string | null = null, value?: boolean) => {
			const next = value ?? !modalLinkHealthShow.value
			modalLinkHealthShow.value = next

			if (next) {
				selectedNodeId.value = nodeId
			} else {
				selectedNodeId.value = null
				nodeLinks.value = []
			}
		}

		return {
			nodes,
			nodeLinks,
			loading,
			loadingLinks,
			error,
			fetchNodes,
			fetchNodeLinks,
			modalShow,
			modalLinkHealthShow,
			selectedNodeId,
			toggleModalForm,
			toggleModalLinkHealth
		}
	},
	{ persist: false }
)
