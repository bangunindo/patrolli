// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/string.prototype'
import '@/prototypes/array.prototype'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { usePipelineBuildStore } from '@/stores/pipeline.builder.store'
import { useProcessorStore } from '@/stores/processors.store'
import { FormMode } from '@@/shared/types/app.type'
import pipelinesApi from '@/app/api/pipelines.api'
import processorsApi from '@/app/api/processors.api'
import EdgeItemsModal from '@/components/pipeline/builder/modals/EdgeItemsModal.vue'
import ProcessorGroupDrawer from '@/components/pipeline/builder/ProcessorGroupDrawer.vue'
import Form from '@/components/pipeline/builder/processor/Form.vue'
import BuilderProcessorNode from '@/components/pipeline/builder/nodes/BuilderProcessorNode.vue'
import BuilderSinkNode from '@/components/pipeline/builder/nodes/BuilderSinkNode.vue'
import BuilderCanvas from '@/components/pipeline/builder/BuilderCanvas.vue'
import PreviewDataModal from '@/components/pipeline/builder/modals/PreviewDataModal.vue'

const dropdownMenuStubs = {
	UiDropdownMenu: { template: '<div class="ui-dropdown-menu"><slot /></div>' },
	UiDropdownMenuTrigger: { template: '<div class="ui-dropdown-menu-trigger"><slot /></div>' },
	UiDropdownMenuContent: { template: '<div class="ui-dropdown-menu-content"><slot /></div>' },
	UiDropdownMenuItem: {
		props: ['disabled'],
		emits: ['select'],
		template:
			'<button type="button" class="ui-dropdown-menu-item" :disabled="disabled" @click="!disabled && $emit(\'select\', $event)"><slot /></button>'
	},
	UiDropdownMenuSeparator: { template: '<hr />' }
}

beforeEach(() => {
	vi.spyOn(pipelinesApi, 'getPipelineInvitations').mockResolvedValue({
		success: true,
		data: { invitations: [] }
	} as any)
})

describe('Pipeline Builder - Processor Group Feature', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()

		vi.spyOn(pipelinesApi, 'getPipelineNode').mockResolvedValue({
			success: true,
			data: {
				last_updated: '2026-10-22T00:00:00Z',
				content: { kind: 'processor_group', data: { processors: [] } }
			}
		} as any)

		vi.spyOn(pipelinesApi, 'updatePipelineGraph').mockResolvedValue({
			success: true,
			data: { last_updated: '2026-10-22T00:00:00Z' }
		} as any)

		vi.spyOn(processorsApi, 'get').mockResolvedValue({
			success: true,
			data: { processors: [], total: 0 }
		} as any)

		vi.spyOn(pipelinesApi, 'updatePipelineNode').mockResolvedValue({
			success: true,
			data: {}
		} as any)
	})

	it('initializes processor node with empty processors array and 0 count', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode(100, 200, 'My Processor Group')

		expect(procNode).toBeDefined()
		expect(procNode.type).toBe('processor')
		expect(procNode.label).toBe('My Processor Group')
		expect(procNode.data.processors).toEqual([])
		expect(procNode.data.processCount).toBe(0)
		expect(procNode.data.activeCount).toBe(0)
	})

	it('adds a processor to processor group and syncs counts', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode()

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Processor 1',
			module: 'null',
			status: true
		})

		expect(procNode.data.processors?.length).toBe(1)
		expect(procNode.data.processCount).toBe(1)
		expect(procNode.data.activeCount).toBe(1)

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-2',
			name: 'Processor 2',
			module: 'attribute_filter',
			status: false
		})

		expect(procNode.data.processors?.length).toBe(2)
		expect(procNode.data.processCount).toBe(2)
		expect(procNode.data.activeCount).toBe(1)
	})

	it('updates processor in group', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode()

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Processor 1',
			module: 'null',
			status: true
		})

		store.updateProcessorInGroup(procNode.id, 'p-1', {
			name: 'Updated Processor Name',
			module: 'drop_attributes'
		})

		const item = procNode.data.processors?.find((p) => p.processor_id === 'p-1')
		expect(item?.name).toBe('Updated Processor Name')
		expect(item?.module).toBe('drop_attributes')
	})

	it('toggles processor active status and updates activeCount', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode()

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Processor 1',
			module: 'null',
			status: true
		})

		expect(procNode.data.activeCount).toBe(1)

		// Toggle to disabled
		store.toggleProcessorStatus(procNode.id, 'p-1')
		expect(procNode.data.processors?.[0].status).toBe(false)
		expect(procNode.data.activeCount).toBe(0)

		// Toggle back to enabled
		store.toggleProcessorStatus(procNode.id, 'p-1')
		expect(procNode.data.processors?.[0].status).toBe(true)
		expect(procNode.data.activeCount).toBe(1)
	})

	it('reorders processors in sequence', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode()

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'First',
			module: 'null'
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-2',
			name: 'Second',
			module: 'null'
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-3',
			name: 'Third',
			module: 'null'
		})

		// Move 'First' (index 0) to index 2
		store.reorderProcessorGroup(procNode.id, 0, 2)

		expect(procNode.data.processors?.map((p) => p.name)).toEqual(['Second', 'Third', 'First'])
	})

	it('bulk disables and bulk deletes processors', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode()

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'P1',
			module: 'null',
			status: true
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-2',
			name: 'P2',
			module: 'null',
			status: true
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-3',
			name: 'P3',
			module: 'null',
			status: true
		})

		// Bulk disable p-1 and p-2
		store.bulkDisableProcessors(procNode.id, ['p-1', 'p-2'])
		expect(procNode.data.activeCount).toBe(1)
		expect(procNode.data.processors?.[0].status).toBe(false)
		expect(procNode.data.processors?.[1].status).toBe(false)
		expect(procNode.data.processors?.[2].status).toBe(true)

		// Bulk delete p-1 and p-3
		store.bulkDeleteProcessors(procNode.id, ['p-1', 'p-3'])
		expect(procNode.data.processors?.length).toBe(1)
		expect(procNode.data.processors?.[0].processor_id).toBe('p-2')
		expect(procNode.data.processCount).toBe(1)
	})

	it('EdgeItemsModal Select All selects all items and deselects all on second click', async () => {
		const store = usePipelineBuildStore()
		store.edgeItemModal.isOpen = true
		store.edgeItemModal.edgeId = 'edge-1'
		store.pipelineItems = [
			{ item_id: 'i-1', name: 'Item 1', host_id: 'host-1' },
			{ item_id: 'i-2', name: 'Item 2', host_id: 'host-1' }
		]

		const wrapper = mount(EdgeItemsModal, {
			global: {
				stubs: {
					'b-checkbox': {
						name: 'BCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked !== undefined ? checked : modelValue" /></div>',
						props: ['modelValue', 'checked']
					},
					AppInputText: true,
					AppInputSelect: true
				}
			}
		})

		await flushPromises()

		const selectAllContainer = wrapper.find('.group.cursor-pointer')
		expect(selectAllContainer.exists()).toBe(true)

		// 1. Click Select All
		await selectAllContainer.trigger('click')
		await flushPromises()
		expect(wrapper.text()).toContain('2 items selected')

		// 2. Click Select All again to deselect
		await selectAllContainer.trigger('click')
		await flushPromises()
		expect(wrapper.text()).toContain('0 items selected')

		// 3. Click individual item row
		const rows = wrapper.findAll('.cursor-pointer')
		// rows[0] is selectAllContainer, rows[1] is item 1
		await rows[1].trigger('click')
		await flushPromises()
		expect(wrapper.text()).toContain('1 items selected')
	})

	it('EdgeItemsModal correctly checks checkboxes for pre-selected items on open', async () => {
		const store = usePipelineBuildStore()
		const sourceNode = store.addSourceNode(0, 0)
		const procNode = store.addProcessorNode(200, 0, 'Group 1')
		store.pipelineItems = [
			{ item_id: 'i-1', name: 'Item 1', host_id: 'host-1' },
			{ item_id: 'i-2', name: 'Item 2', host_id: 'host-1' },
			{ item_id: 'i-3', name: 'Item 3', host_id: 'host-1' }
		]

		const edgeId = store.connectNodes(sourceNode.id, procNode.id)
		const edge = store.edges.find((e) => e.id === edgeId)
		if (edge) {
			edge.data = {
				...edge.data,
				selectedItemIds: ['i-1', { item_id: 'i-3', name: 'Item 3' }]
			}
		}

		store.edgeItemModal.edgeId = edgeId
		store.edgeItemModal.isOpen = true

		const wrapper = mount(EdgeItemsModal, {
			global: {
				stubs: {
					UiCheckbox: {
						name: 'UiCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked']
					},
					'ui-checkbox': {
						name: 'UiCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked']
					},
					'b-checkbox': {
						name: 'BCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked']
					},
					AppInputText: true,
					AppInputSelect: true
				}
			}
		})

		await flushPromises()

		expect(wrapper.text()).toContain('2 items selected')

		const checkboxInputs = wrapper.findAll('.b-checkbox-stub input[type="checkbox"]')
		expect(checkboxInputs.length).toBe(4)

		const selectAllInput = checkboxInputs[0].element as HTMLInputElement
		const item1Input = checkboxInputs[1].element as HTMLInputElement
		const item2Input = checkboxInputs[2].element as HTMLInputElement
		const item3Input = checkboxInputs[3].element as HTMLInputElement

		expect(selectAllInput.checked).toBe(false)
		expect(item1Input.checked).toBe(true)
		expect(item2Input.checked).toBe(false)
		expect(item3Input.checked).toBe(true)

		const saveButton = wrapper
			.findAll('button')
			.find((btn) => btn.text().includes('Apply') || btn.text().includes('Save'))
		if (saveButton) {
			await saveButton.trigger('click')
			await flushPromises()
			expect(store.edgeItemModal.isOpen).toBe(false)
			expect(edge?.data.selectedItemIds).toEqual(['i-1', 'i-3'])
			expect(edge?.data.label).toBe('2 Items')
		}
	})

	it('EdgeItemsModal retains 0 items selected when edge.data.selectedItemIds is initially empty', async () => {
		const store = usePipelineBuildStore()
		const sourceNode = store.addSourceNode(0, 0)
		sourceNode.data.items = [
			{ item_id: 'i-1', name: 'Item 1' },
			{ item_id: 'i-2', name: 'Item 2' }
		]
		const procNode = store.addProcessorNode(200, 0, 'Group 1')
		store.pipelineItems = [
			{ item_id: 'i-1', name: 'Item 1', host_id: 'host-1' },
			{ item_id: 'i-2', name: 'Item 2', host_id: 'host-1' },
			{ item_id: 'i-3', name: 'Item 3', host_id: 'host-1' }
		]

		const edgeId = store.connectNodes(sourceNode.id, procNode.id)
		const edge = store.edges.find((e) => e.id === edgeId)
		if (edge) {
			edge.data = {
				...edge.data,
				label: '0 Items',
				selectedItemIds: []
			}
		}

		store.openEdgeItemSelector(edgeId)

		const wrapper = mount(EdgeItemsModal, {
			global: {
				stubs: {
					UiCheckbox: {
						name: 'UiCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked', 'color']
					},
					'ui-checkbox': {
						name: 'UiCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked', 'color']
					},
					'b-checkbox': {
						name: 'BCheckbox',
						template:
							'<div class="b-checkbox-stub"><input type="checkbox" :checked="checked === true || (checked === undefined && Boolean(modelValue))" /></div>',
						props: ['modelValue', 'checked', 'color']
					},
					AppInputText: true,
					AppInputSelect: true
				}
			}
		})

		await flushPromises()

		expect(wrapper.text()).toContain('0 items selected')

		const checkboxInputs = wrapper.findAll('.b-checkbox-stub input[type="checkbox"]')
		expect(checkboxInputs.length).toBe(4)

		const item1Input = checkboxInputs[1].element as HTMLInputElement
		const item2Input = checkboxInputs[2].element as HTMLInputElement
		const item3Input = checkboxInputs[3].element as HTMLInputElement

		expect(item1Input.checked).toBe(false)
		expect(item2Input.checked).toBe(false)
		expect(item3Input.checked).toBe(false)
	})

	it('ProcessorGroupDrawer shows View / Edit, Disable, and Delete in 3-dots action menu', async () => {
		const store = usePipelineBuildStore()
		const processorStore = useProcessorStore()

		const procNode = store.addProcessorNode(100, 200, 'Test Group')
		store.selectedNode = procNode
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'proc-detail-1',
			name: 'Processor Sample',
			module: 'attribute_filter',
			status: true
		})

		vi.spyOn(processorsApi, 'get').mockResolvedValue({
			success: true,
			data: {
				processors: [
					{
						processor_id: 'proc-detail-1',
						name: 'Processor Sample',
						adm_status: 1,
						last_updated: '2026-10-22T00:00:00Z',
						config: {
							module: 'attribute_filter',
							config: { match: {} }
						}
					} as any
				],
				total: 1
			}
		} as any)

		const wrapper = mount(ProcessorGroupDrawer, {
			global: {
				stubs: {
					AppInputText: true,
					...dropdownMenuStubs
				}
			}
		})

		await flushPromises()

		const actionButton = wrapper.find('button[title="Actions"]')
		expect(actionButton.exists()).toBe(true)

		const updatedMenuButtons = wrapper.findAll('.ui-dropdown-menu-item')
		expect(updatedMenuButtons.length).toBe(3)
		expect(updatedMenuButtons.some((b) => b.text().includes('Preview Data'))).toBe(false)
		expect(updatedMenuButtons.some((b) => b.text().includes('Disable'))).toBe(true)
		expect(updatedMenuButtons.some((b) => b.text().includes('Delete'))).toBe(true)
		const viewEditBtn = updatedMenuButtons.find((b) => b.text().includes('View / Edit'))
		expect(viewEditBtn).toBeDefined()

		await viewEditBtn!.trigger('click')
		await flushPromises()

		expect(processorStore.processorModalShow).toBe(true)
		expect(processorStore.currentProcessor?.processor_id).toBe('proc-detail-1')
		;(wrapper.vm as any).handleOpenPreviewData()
		expect(store.previewDataModal.isOpen).toBe(true)
		expect(store.previewDataModal.nodeId).toBe(procNode.id)
	})

	it('ProcessorGroupDrawer Add Processor opens modal form and adds processor to local draft', async () => {
		const store = usePipelineBuildStore()
		const processorStore = useProcessorStore()
		store.pipelineId = 'pipe-1'
		store.canvasId = 'canvas-1'
		const graphSpy = vi.spyOn(pipelinesApi, 'updatePipelineGraph')
		const nodeSpy = vi.spyOn(pipelinesApi, 'updatePipelineNode')

		const procNode = store.addProcessorNode(100, 200, 'Test Group')
		store.selectedNode = procNode
		store.isDirty = false

		const wrapper = mount(ProcessorGroupDrawer, {
			global: {
				stubs: {
					AppInputText: true,
					...dropdownMenuStubs
				}
			}
		})

		// Click "Add Processor"
		const buttons = wrapper.findAll('button')
		const addBtn = buttons.find((b) => b.text().includes('Add Processor'))
		expect(addBtn).toBeDefined()
		await addBtn!.trigger('click')
		await flushPromises()

		expect(processorStore.processorModalShow).toBe(true)
		expect(processorStore.processorFormMode).toBe(FormMode.ADD)
		expect(typeof processorStore.customSubmitHandler).toBe('function')
		expect(processorStore.lockedCluster).toBeDefined()

		// Simulate form submit
		await processorStore.customSubmitHandler!({
			name: 'Brand New In-Memory Processor',
			adm_status: 1,
			config: {
				type: 'drop_attributes',
				config: { keys: { record: ['token'] } }
			}
		})

		expect(procNode.data.processors?.length).toBe(1)
		const created = procNode.data.processors![0]
		expect(created.name).toBe('Brand New In-Memory Processor')
		expect(created.module).toBe('drop_attributes')
		expect(created.processor_id).toBeDefined()
		expect(created.processor_id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
		)
		expect(store.isDirty).toBe(true)
		expect(graphSpy).not.toHaveBeenCalled()
		expect(nodeSpy).not.toHaveBeenCalled()
	})

	it('Processor Form locks cluster (read-only) and submits valid payload', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const processorStore = useProcessorStore()
		let submittedPayload: any = null

		processorStore.toggleProcessorModalForm(
			true,
			FormMode.ADD,
			null,
			async (payload: any) => {
				submittedPayload = payload
				return true
			},
			{
				lockedCluster: 'http://test-pipeline-cluster.local:8080'
			}
		)

		const wrapper = mount(Form, {
			global: {
				plugins: [pinia],
				stubs: {
					AppInputCluster: {
						name: 'AppInputCluster',
						template:
							'<div class="app-input-cluster-stub" :data-disabled="disabled" :data-cluster="modelValue"></div>',
						props: ['modelValue', 'disabled']
					},
					AppInputText: true
				}
			}
		})

		await flushPromises()

		// 1. Cluster input is disabled and matches lockedCluster
		const clusterStub = wrapper.find('.app-input-cluster-stub')
		expect(clusterStub.exists()).toBe(true)
		expect(clusterStub.attributes('data-disabled')).toBe('true')
		expect(clusterStub.attributes('data-cluster')).toBe(
			'http://test-pipeline-cluster.local:8080'
		)

		// 2. Trigger submit via DynamicZodForm
		const dynamicForm = wrapper.findComponent({ name: 'DynamicZodForm' })
		dynamicForm.vm.$emit('submit', {
			name: 'Test Processor',
			adm_status: 1,
			config: {
				type: 'drop_attributes',
				config: {}
			}
		})
		await flushPromises()

		expect(submittedPayload).toEqual({
			name: 'Test Processor',
			adm_status: 1,
			config: {
				type: 'drop_attributes',
				module: 'drop_attributes',
				config: {}
			}
		})
	})

	it('BuilderProcessorNode + Processor button opens modal form and adds processor to local draft', async () => {
		const store = usePipelineBuildStore()
		const processorStore = useProcessorStore()
		store.pipelineId = 'pipe-1'
		store.canvasId = 'canvas-1'

		const procNode = store.addProcessorNode(100, 200, 'Test Node Group')

		const wrapper = mount(BuilderProcessorNode, {
			props: {
				id: procNode.id,
				data: procNode.data
			},
			global: {
				stubs: {
					Handle: true
				}
			}
		})

		await flushPromises()

		// Find bottom button "+ Processor"
		const buttons = wrapper.findAll('button')
		const procBtn = buttons.find((b) => b.text().trim() === 'Processor')
		expect(procBtn).toBeDefined()

		await procBtn!.trigger('click')
		await flushPromises()

		expect(store.selectedNode?.id).toBe(procNode.id)
		expect(processorStore.processorModalShow).toBe(true)
		expect(processorStore.processorFormMode).toBe(FormMode.ADD)
		expect(typeof processorStore.customSubmitHandler).toBe('function')

		// Submit form
		await processorStore.customSubmitHandler!({
			name: 'Sub-Processor Added From Node',
			adm_status: 1,
			config: {
				type: 'attribute_filter',
				config: {}
			}
		})

		expect(procNode.data.processors?.length).toBe(1)
		expect(procNode.data.processors![0].name).toBe('Sub-Processor Added From Node')
		expect(procNode.data.processors![0].module).toBe('attribute_filter')
	})

	it('BuilderCanvas deletes selected nodes via keyboard Delete/Backspace key and ignores when typing in input', async () => {
		const store = usePipelineBuildStore()
		const node1 = store.addProcessorNode(100, 100, 'To Delete Node')
		const node2 = store.addProcessorNode(300, 100, 'Keep Node')
		store.selectedNode = node1

		const wrapper = mount(BuilderCanvas, {
			global: {
				stubs: {
					VueFlow: {
						template: '<div class="vue-flow-stub"><slot/></div>'
					},
					Background: true,
					CanvasBottomControls: true,
					CanvasNodeToolbar: true,
					CanvasEmptyState: true,
					EdgeItemsModal: true,
					SourceNode: true,
					BuilderProcessorNode: true,
					BuilderSinkNode: true,
					BuilderEdge: true
				}
			}
		})

		await flushPromises()

		// 1. Press Backspace while focused inside an input -> node should NOT be deleted
		const inputElem = document.createElement('input')
		document.body.appendChild(inputElem)
		inputElem.focus()

		const inputEvent = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true })
		inputElem.dispatchEvent(inputEvent)
		await flushPromises()

		expect(store.nodes.find((n: any) => n.id === node1.id)).toBeDefined()

		// 2. Press Delete on window when node is selected -> node SHOULD be deleted
		document.body.removeChild(inputElem)
		const deleteEvent = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })
		window.dispatchEvent(deleteEvent)
		await flushPromises()

		expect(store.nodes.find((n: any) => n.id === node1.id)).toBeUndefined()
		expect(store.nodes.find((n: any) => n.id === node2.id)).toBeDefined()
		expect(store.selectedNode).toBeUndefined()

		wrapper.unmount()
	})

	it('autoLayout arranges nodes horizontally along connection lines with spacious separation', () => {
		const store = usePipelineBuildStore()
		store.nodes = []
		store.edges = []

		const source = store.addSourceNode(500, 500)
		const proc1 = store.addProcessorNode(0, 0, 'Proc 1')
		const proc2 = store.addProcessorNode(10, 10, 'Proc 2')
		const sink = store.addSinkNode(20, 20)

		// Connect: Source -> Proc 1 -> Proc 2 -> Sink
		store.connectNodes(source.id, proc1.id)
		store.connectNodes(proc1.id, proc2.id)
		store.connectNodes(proc2.id, sink.id)

		store.autoLayout()

		// 1. Order along connection lines: Source.x < Proc1.x < Proc2.x < Sink.x
		expect(source.position.x).toBeLessThan(proc1.position.x)
		expect(proc1.position.x).toBeLessThan(proc2.position.x)
		expect(proc2.position.x).toBeLessThan(sink.position.x)

		// 2. Wide horizontal separation (>= 250px)
		expect(proc1.position.x - source.position.x).toBeGreaterThanOrEqual(250)
		expect(proc2.position.x - proc1.position.x).toBeGreaterThanOrEqual(250)
		expect(sink.position.x - proc2.position.x).toBeGreaterThanOrEqual(250)
	})

	it('autoLayout places parallel branches on separate Y levels without overlap', () => {
		const store = usePipelineBuildStore()
		store.nodes = []
		store.edges = []

		const source = store.addSourceNode(0, 0)
		const procA = store.addProcessorNode(0, 0, 'Branch A')
		const procB = store.addProcessorNode(0, 0, 'Branch B')

		// Parallel branches from Source: Source -> ProcA, Source -> ProcB
		store.connectNodes(source.id, procA.id)
		store.connectNodes(source.id, procB.id)

		store.autoLayout()

		// Both branches should be to the right of source
		expect(procA.position.x).toBeGreaterThanOrEqual(source.position.x + 250)
		expect(procB.position.x).toBeGreaterThanOrEqual(source.position.x + 250)

		// ProcA and ProcB must be placed on distinct Y levels with vertical spacing >= 100px
		const verticalDistance = Math.abs(procA.position.y - procB.position.y)
		expect(verticalDistance).toBeGreaterThanOrEqual(100)
	})

	it('renders selected sink name instead of kafka in BuilderSinkNode component', () => {
		const store = usePipelineBuildStore()
		store.availableSinks = [{ sink_id: 'sink-1', name: 'SINK 1', type: 'kafka' }] as any

		// Case 1: unselected sink node
		const wrapperUnselected = mount(BuilderSinkNode, {
			props: {
				id: 'sink-node-1',
				data: {
					id: 'sink-node-1',
					name: 'Sink Target',
					type: 'No sink selected'
				}
			},
			global: {
				stubs: {
					Handle: true
				}
			}
		})
		expect(wrapperUnselected.text()).toContain('Sink Target')
		expect(wrapperUnselected.text()).toContain('No sink selected')
		expect(wrapperUnselected.text()).not.toContain('Kafka')

		// Case 2: sink selected
		const wrapperSelected = mount(BuilderSinkNode, {
			props: {
				id: 'sink-node-2',
				data: {
					id: 'sink-node-2',
					sinkId: 'sink-1',
					name: 'Sink Target',
					sinkName: 'SINK 1',
					type: 'kafka'
				}
			},
			global: {
				stubs: {
					Handle: true
				}
			}
		})
		expect(wrapperSelected.text()).toContain('Sink Target')
		expect(wrapperSelected.text()).toContain('SINK 1')
		expect(wrapperSelected.text()).not.toContain('Kafka')
	})

	it('auto-matches items and suppresses modal when source already has another processor group connection', () => {
		const store = usePipelineBuildStore()
		store.nodes = []
		store.edges = []
		store.edgeItemModal.isOpen = false

		const source = store.addSourceNode(100, 100)
		source.data.items = ['item-alpha', 'item-beta', 'item-gamma']
		source.data.itemCount = 3
		source.data.item_count = 3

		const proc1 = store.addProcessorNode(350, 100, 'Processor Group 1')
		const proc2 = store.addProcessorNode(350, 250, 'Processor Group 2')

		// 1. First connection from source to proc1 -> opens modal, starts with 0 Items
		const edge1Id = store.connectNodes(source.id, proc1.id)
		expect(store.edgeItemModal.isOpen).toBe(true)
		expect(store.edgeItemModal.edgeId).toBe(edge1Id)

		// Close modal and apply items
		store.closeEdgeItemSelector()
		store.applyEdgeItems(edge1Id, ['item-alpha', 'item-beta', 'item-gamma'])

		// 2. Second connection from source to proc2 -> must NOT open modal, and auto-match items from source
		const edge2Id = store.connectNodes(source.id, proc2.id)
		expect(store.edgeItemModal.isOpen).toBe(false)

		const edge2 = store.edges.find((e) => e.id === edge2Id)
		expect(edge2?.data?.label).toBe('3 Items')
		expect(edge2?.data?.selectedItemIds).toEqual(['item-alpha', 'item-beta', 'item-gamma'])
		expect(proc2.data.itemCount).toBe(3)
	})

	it('marks store as dirty when node is dragged and dropped (node-drag-stop)', () => {
		const store = usePipelineBuildStore()
		store.isDirty = false
		expect(store.isDirty).toBe(false)

		const wrapper = mount(BuilderCanvas, {
			global: {
				stubs: {
					VueFlow: {
						name: 'VueFlow',
						template: '<div class="vue-flow-stub"><slot /></div>',
						emits: ['node-drag-stop']
					},
					Background: true,
					CanvasBottomControls: true,
					CanvasNodeToolbar: true,
					CanvasEmptyState: true,
					EdgeItemsModal: true,
					SourceNode: true,
					BuilderProcessorNode: true,
					BuilderSinkNode: true,
					BuilderEdge: true
				}
			}
		})

		const vueFlowComponent = wrapper.findComponent({ name: 'VueFlow' })
		expect(vueFlowComponent.exists()).toBe(true)
		vueFlowComponent.vm.$emit('node-drag-stop')

		expect(store.isDirty).toBe(true)
	})

	it('loads processor group with disabled status (adm_status: 0) on reload and correctly updates activeCount', async () => {
		const store = usePipelineBuildStore()
		const procNodeId = 'proc-group-node-101'

		vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue({
			success: true,
			data: {
				pipeline_id: 'pipe-reload-1',
				canvases: [{ canvas_id: 'canvas-reload-1' }]
			}
		} as any)

		vi.spyOn(pipelinesApi, 'getPipelineGraph').mockResolvedValue({
			success: true,
			data: {
				canvas_id: 'canvas-reload-1',
				graph: {
					nodes: [
						{
							node_id: procNodeId,
							kind: 'processor_group',
							position_x: 200,
							position_y: 200,
							data: {
								name: 'Filter Pipeline Group',
								processors: [
									{
										processor_id: 'p-1',
										name: 'Active Filter',
										module: 'attribute_filter'
									},
									{
										processor_id: 'p-2',
										name: 'Disabled Drop',
										module: 'drop_attributes'
									}
								]
							}
						}
					],
					relations: []
				}
			}
		} as any)

		// getPipelineNode returns real content with adm_status: 1 (active) and 0 (disabled)
		vi.spyOn(pipelinesApi, 'getPipelineNode').mockResolvedValue({
			success: true,
			data: {
				node_id: procNodeId,
				kind: 'processor_group',
				data: {
					processors: [
						{
							processor_id: 'p-1',
							name: 'Active Filter',
							adm_status: 1,
							config: { type: 'attribute_filter' }
						},
						{
							processor_id: 'p-2',
							name: 'Disabled Drop',
							adm_status: 0,
							config: { type: 'drop_attributes' }
						}
					]
				}
			}
		} as any)

		await store.loadBuilder('pipe-reload-1', 'canvas-reload-1')

		const procNode = store.nodes.find((n) => n.id === procNodeId)
		expect(procNode).toBeDefined()
		expect(procNode?.data.processors?.length).toBe(2)

		const p1 = procNode?.data.processors?.find((p: any) => p.processor_id === 'p-1')
		const p2 = procNode?.data.processors?.find((p: any) => p.processor_id === 'p-2')

		expect(p1?.status).toBe(true)
		expect(p2?.status).toBe(false)
		expect(procNode?.data.activeCount).toBe(1)
	})

	it('renders Disabled badge and line-through text in ProcessorGroupDrawer for disabled processor', async () => {
		const store = usePipelineBuildStore()

		const procNode = {
			id: 'proc-drawer-test',
			type: 'processor',
			label: 'Transform Group',
			data: {
				name: 'Transform Group',
				processors: [
					{
						processor_id: 'proc-active',
						name: 'Active Processor',
						module: 'attribute_filter',
						status: true
					},
					{
						processor_id: 'proc-disabled',
						name: 'Disabled Processor',
						module: 'drop_attributes',
						status: false
					}
				]
			}
		}

		store.nodes = [procNode as any]
		store.selectedNode = procNode as any

		const wrapper = mount(ProcessorGroupDrawer, {
			global: {
				stubs: {
					AppInputText: true,
					...dropdownMenuStubs
				}
			}
		})

		const textContent = wrapper.text()
		expect(textContent).toContain('Active Processor')
		expect(textContent).toContain('Disabled Processor')
		// Verify Disabled badge is displayed
		expect(textContent).toContain('Disabled')

		// Verify disabled text styling
		const nameSpans = wrapper.findAll('span.text-xs.font-medium')
		const disabledSpan = nameSpans.find((el) => el.text().includes('Disabled Processor'))
		expect(disabledSpan).toBeDefined()
		expect(disabledSpan?.classes()).toContain('line-through')

		// Verify disabled processor action dropdown shows Enable and toggles status back to active
		const menus = wrapper.findAll('.ui-dropdown-menu-content')
		expect(menus.length).toBe(2)
		const disabledMenuButtons = menus[1]!.findAll('.ui-dropdown-menu-item')
		const enableBtn = disabledMenuButtons.find((b) => b.text().trim() === 'Enable')
		expect(enableBtn).toBeDefined()

		await enableBtn!.trigger('click')
		await flushPromises()

		expect(procNode.data.processors[1]!.status).toBe(true)
	})

	function stubMockWebSocket() {
		const createdSockets: Array<{
			url: string
			sent: string[]
			readyState: number
			onopen: ((ev: any) => void) | null
			onmessage: ((ev: any) => void) | null
			onclose: ((ev: any) => void) | null
			onerror: ((ev: any) => void) | null
			send: ReturnType<typeof vi.fn>
			close: ReturnType<typeof vi.fn>
		}> = []

		const OriginalWebSocket = globalThis.WebSocket
		class MockWebSocket {
			static CONNECTING = 0
			static OPEN = 1
			static CLOSING = 2
			static CLOSED = 3

			url: string
			readyState = MockWebSocket.CONNECTING
			sent: string[] = []
			onopen: ((ev: any) => void) | null = null
			onmessage: ((ev: any) => void) | null = null
			onclose: ((ev: any) => void) | null = null
			onerror: ((ev: any) => void) | null = null

			send = vi.fn((payload: string) => {
				this.sent.push(payload)
			})
			close = vi.fn(() => {
				this.readyState = MockWebSocket.CLOSED
			})

			constructor(url: string) {
				this.url = url
				createdSockets.push(this)
			}
		}

		vi.stubGlobal('WebSocket', MockWebSocket)

		return {
			createdSockets,
			MockWebSocket,
			restore: () => vi.stubGlobal('WebSocket', OriginalWebSocket)
		}
	}

	it('connects PreviewDataModal to Nitro BFF pipeline node preview WebSocket endpoint and handles PR #61 protocol', async () => {
		const { createdSockets, MockWebSocket, restore } = stubMockWebSocket()

		try {
			const pinia = createPinia()
			setActivePinia(pinia)

			const store = usePipelineBuildStore(pinia)
			store.pipelineId = 'pipe-uuid-1'
			store.canvasId = 'canvas-uuid-1'
			store.clusterUrl = 'http://cluster-alpha.internal:8080/cluster-alpha'
			store.isDirty = true

			const node = {
				id: 'node-uuid-1',
				node_id: 'node-uuid-1',
				type: 'processor',
				data: {
					name: 'Group Alpha',
					processors: [
						{
							processor_id: 'proc-uuid-1',
							name: 'Filter Step',
							module: 'attribute_filter',
							status: true,
							config: {
								type: 'attribute_filter',
								config: { match: { key: 'env' } }
							}
						},
						{
							processor_id: 'proc-uuid-2',
							name: 'Drop Step',
							module: 'drop_attributes',
							status: true,
							config: {
								type: 'drop_attributes',
								config: { keys: ['secret'] }
							}
						}
					]
				}
			} as any
			store.nodes = [node]
			store.selectedNode = node

			store.openPreviewDataModal('node-uuid-1')

			const wrapper = mount(PreviewDataModal, {
				global: {
					plugins: [pinia],
					stubs: dropdownMenuStubs
				}
			})

			await flushPromises()
			expect(wrapper.text()).toContain('Preview Data Mode')
			expect(wrapper.text()).toContain('Group Alpha')
			expect(wrapper.text()).toContain('Processors in Sequence')
			expect(wrapper.text()).toContain('Record Before')
			expect(wrapper.text()).toContain('Record After')
			expect(wrapper.text()).toContain('Filter Step')
			expect(wrapper.text()).toContain('Drop Step')
			expect(wrapper.text()).not.toContain('Target')

			expect(createdSockets.length).toBe(1)
			const sock = createdSockets[0]!

			expect(sock.url).toContain(
				'/cluster-alpha/ws/v1/pipelines/pipe-uuid-1/canvases/canvas-uuid-1/nodes/node-uuid-1/preview'
			)
			expect(sock.url).not.toContain('cluster-alpha.internal:8080')

			sock.readyState = MockWebSocket.OPEN
			sock.onopen?.(new Event('open'))
			await flushPromises()

			expect(sock.sent.length).toBe(1)
			const initialDraft = JSON.parse(sock.sent[0]!)
			expect(initialDraft).toEqual({
				type: 'draft',
				id: 1,
				processors: [
					{
						processor_id: 'proc-uuid-1',
						name: 'Filter Step',
						adm_status: 1,
						config: {
							type: 'attribute_filter',
							config: { match: { key: 'env' } }
						}
					},
					{
						processor_id: 'proc-uuid-2',
						name: 'Drop Step',
						adm_status: 1,
						config: {
							type: 'drop_attributes',
							config: { keys: ['secret'] }
						}
					}
				]
			})

			sock.onmessage?.({
				data: JSON.stringify({ type: 'reset', draft_id: 1 })
			})
			sock.onmessage?.({
				data: JSON.stringify({
					type: 'record',
					draft_id: 1,
					sample: 10,
					index: 0,
					before: { msg: 'hello' },
					after: [{ msg: 'hello-transformed' }],
					error: null
				})
			})
			sock.onmessage?.({
				data: JSON.stringify({
					type: 'record',
					draft_id: 1,
					sample: 11,
					index: 0,
					before: { msg: 'split-me' },
					after: [{ part: 1 }, { part: 2 }],
					error: 'processor Lookup: attribute lookup skipped a rule'
				})
			})
			sock.onmessage?.({
				data: JSON.stringify({
					type: 'record',
					draft_id: 1,
					sample: 12,
					index: 0,
					before: { msg: 'drop-me' },
					after: [],
					error: null
				})
			})
			await wrapper.vm.$nextTick()

			expect((wrapper.vm as any).capturedRecords.length).toBe(3)
			expect((wrapper.vm as any).capturedRecords[0].status).toBe('200 OK')
			expect((wrapper.vm as any).capturedRecords[1].status).toBe('WARNING')
			expect((wrapper.vm as any).capturedRecords[2].status).toBe('FILTERED')

			const renderedRecordTitles = wrapper
				.findAll('[data-testid="preview-record-card"]')
				.map((el) => el.text())
			expect(renderedRecordTitles[0]).toContain('Record #1')
			expect(renderedRecordTitles[1]).toContain('Record #2')
			expect(renderedRecordTitles[2]).toContain('Record #3')

			const recordCard = wrapper
				.findAll('.cursor-pointer')
				.find((el) => el.text().includes('Record #2'))
			expect(recordCard).toBeDefined()
			await recordCard?.trigger('click')
			await wrapper.vm.$nextTick()

			expect(wrapper.text()).toContain('Back to List')
			expect(wrapper.text()).toContain('Viewing Record #2')
			const diffToolbar = wrapper.find('[data-testid="preview-diff-toolbar"]')
			expect(diffToolbar.text()).toContain('2 Records')
			expect(diffToolbar.find('[data-testid="output-tab-1"]').exists()).toBe(true)
			expect(diffToolbar.find('[data-testid="output-tab-all"]').exists()).toBe(true)
			expect(wrapper.find('[data-testid="preview-record-error"]').text()).toContain(
				'attribute lookup skipped a rule'
			)
			expect(wrapper.text()).toContain('"part": 1')
			expect(wrapper.text()).not.toContain('"part": 2')

			await wrapper.find('[data-testid="output-tab-1"]').trigger('click')
			await wrapper.vm.$nextTick()
			expect(wrapper.text()).toContain('"part": 2')

			await wrapper.find('[data-testid="output-tab-all"]').trigger('click')
			await wrapper.vm.$nextTick()
			expect(wrapper.text()).toContain('"part": 1')
			expect(wrapper.text()).toContain('"part": 2')

			sock.onmessage?.({
				data: JSON.stringify({ type: 'evict', sample: 10 })
			})
			await wrapper.vm.$nextTick()
			expect((wrapper.vm as any).capturedRecords.length).toBe(2)
			expect((wrapper.vm as any).capturedRecords.some((r: any) => r.sample === 10)).toBe(
				false
			)
			expect((wrapper.vm as any).selectedRecordIndex).toBe(0)
			expect(wrapper.text()).toContain('Viewing Record #2')

			sock.onmessage?.({
				data: JSON.stringify({
					type: 'record',
					draft_id: 1,
					sample: 13,
					index: 0,
					before: { msg: 'after-evict' },
					after: [{ msg: 'after-evict-out' }],
					error: null
				})
			})
			await wrapper.vm.$nextTick()
			expect((wrapper.vm as any).capturedRecords.length).toBe(3)
			expect((wrapper.vm as any).capturedRecords.map((r: any) => r.id)).toEqual([2, 3, 4])
			expect(wrapper.text()).toContain('Viewing Record #2')

			const backBtn = wrapper.findAll('button').find((b) => b.text().includes('Back to List'))
			expect(backBtn).toBeDefined()
			await backBtn?.trigger('click')
			await wrapper.vm.$nextTick()
			expect(wrapper.text()).not.toContain('Viewing Record #2')

			const stopBtn = wrapper.find('button[title="Stop pooling"]')
			expect(stopBtn.exists()).toBe(true)
			await stopBtn.trigger('click')
			await wrapper.vm.$nextTick()

			expect((wrapper.vm as any).isPooling).toBe(false)
			expect(sock.close).not.toHaveBeenCalled()
			expect(JSON.parse(sock.sent[sock.sent.length - 1]!)).toEqual({ type: 'pause' })

			const sentCountAfterPause = sock.sent.length
			store.toggleProcessorStatus('node-uuid-1', 'proc-uuid-2')
			await wrapper.vm.$nextTick()

			expect(sock.sent.length).toBe(sentCountAfterPause)
			expect(JSON.parse(sock.sent[sock.sent.length - 1]!)).toEqual({ type: 'pause' })

			const recordCard3 = wrapper
				.findAll('.cursor-pointer')
				.find((el) => el.text().includes('Record #3'))
			await recordCard3?.trigger('click')
			await wrapper.vm.$nextTick()
			expect((wrapper.vm as any).viewMode).toBe('detail')

			const startBtn = wrapper.find('button[title="Start pooling"]')
			expect(startBtn.exists()).toBe(true)
			await startBtn.trigger('click')
			await wrapper.vm.$nextTick()

			expect((wrapper.vm as any).isPooling).toBe(true)
			const secondDraft = JSON.parse(sock.sent[sock.sent.length - 2]!)
			expect(secondDraft.type).toBe('draft')
			expect(secondDraft.id).toBe(2)
			expect(secondDraft.processors[1].adm_status).toBe(0)
			expect(JSON.parse(sock.sent[sock.sent.length - 1]!)).toEqual({ type: 'resume' })

			sock.onmessage?.({
				data: JSON.stringify({ type: 'reset', draft_id: 2 })
			})
			await wrapper.vm.$nextTick()
			expect((wrapper.vm as any).viewMode).toBe('list')
			expect((wrapper.vm as any).capturedRecords.length).toBe(0)
			expect((wrapper.vm as any).selectedRecordIndex).toBe(0)
			expect(wrapper.text()).not.toContain('Record #3')

			sock.onmessage?.({
				data: JSON.stringify({
					type: 'record',
					draft_id: 2,
					sample: 13,
					index: 0,
					before: { msg: 'replayed' },
					after: [{ msg: 'replayed-out' }],
					error: null
				})
			})
			await wrapper.vm.$nextTick()
			expect((wrapper.vm as any).capturedRecords.map((r: any) => r.id)).toEqual([1])
			expect(wrapper.text()).toContain('Record #1')

			const closeBtn = wrapper.find('button[title="Close Modal"]')
			await closeBtn.trigger('click')
			expect(store.previewDataModal.isOpen).toBe(false)

			store.openPreviewDataModal('node-uuid-1')
			await flushPromises()
			expect(createdSockets.length).toBe(2)
			const sock2 = createdSockets[1]!
			sock2.readyState = MockWebSocket.OPEN
			sock2.onopen?.(new Event('open'))
			await flushPromises()
			expect(JSON.parse(sock2.sent[0]!).id).toBe(1)

			wrapper.unmount()
		} finally {
			restore()
		}
	})

	it('does not endlessly reconnect when WebSocket closes and resolves cluster prefix from pipeline detail canvases', async () => {
		const { createdSockets, restore } = stubMockWebSocket()
		vi.useFakeTimers()

		try {
			const pinia = createPinia()
			setActivePinia(pinia)

			const store = usePipelineBuildStore(pinia)
			store.pipelineId = '01a20432-ce26-7722-8401-a8c612d9b9b5'
			store.canvasId = '01a20432-ce27-7526-8944-4ef281914f9a'
			store.clusterUrl = null
			store.pipelineDetail = {
				pipeline_id: '01a20432-ce26-7722-8401-a8c612d9b9b5',
				canvases: [
					{
						canvas_id: '01a20432-ce27-7526-8944-4ef281914f9a',
						cluster_url: '/patrolli',
						cluster_name: 'patrolli'
					}
				]
			} as any

			const node = {
				id: '01a20432-f6f6-74f9-b72a-c09131dab030',
				node_id: '01a20432-f6f6-74f9-b72a-c09131dab030',
				type: 'processor',
				data: { processors: [] }
			} as any
			store.nodes = [node]
			store.selectedNode = node

			store.openPreviewDataModal('01a20432-f6f6-74f9-b72a-c09131dab030')

			const wrapper = mount(PreviewDataModal, {
				global: {
					plugins: [pinia],
					stubs: dropdownMenuStubs
				}
			})

			await flushPromises()
			expect(createdSockets.length).toBe(1)
			expect(createdSockets[0]!.url).toContain(
				'/patrolli/ws/v1/pipelines/01a20432-ce26-7722-8401-a8c612d9b9b5/canvases/01a20432-ce27-7526-8944-4ef281914f9a/nodes/01a20432-f6f6-74f9-b72a-c09131dab030/preview'
			)

			createdSockets[0]!.onclose?.({ code: 1006, reason: '', wasClean: false })
			await vi.advanceTimersByTimeAsync(5000)
			await flushPromises()

			expect(createdSockets.length).toBe(1)
			expect((wrapper.vm as any).isPooling).toBe(false)

			wrapper.unmount()
		} finally {
			vi.useRealTimers()
			restore()
		}
	})

	it('renders aligned JSON diff, supports Next/Prev Diff wrap-around, and syncs scroll between Before and After panes', async () => {
		const OriginalWebSocket = globalThis.WebSocket
		const sockets: any[] = []
		class DiffMockWebSocket {
			static OPEN = 1
			url: string
			readyState = 1
			onopen: ((ev: any) => void) | null = null
			onmessage: ((ev: any) => void) | null = null
			onclose: ((ev: any) => void) | null = null
			onerror: ((ev: any) => void) | null = null
			send = vi.fn()
			close = vi.fn()
			constructor(url: string) {
				this.url = url
				sockets.push(this)
			}
		}
		vi.stubGlobal('WebSocket', DiffMockWebSocket)

		try {
			const pinia = createPinia()
			setActivePinia(pinia)
			const store = usePipelineBuildStore(pinia)
			store.pipelineId = 'pipe-diff-1'
			store.canvasId = 'canvas-diff-1'
			store.clusterUrl = '/patrolli'
			const node = {
				id: 'node-diff-1',
				node_id: 'node-diff-1',
				type: 'processor',
				data: { name: 'Diff Group', processors: [] }
			} as any
			store.nodes = [node]
			store.selectedNode = node
			store.openPreviewDataModal('node-diff-1')

			const wrapper = mount(PreviewDataModal, {
				global: { plugins: [pinia], stubs: dropdownMenuStubs }
			})
			await flushPromises()

			sockets[0].onmessage?.({
				data: JSON.stringify({
					type: 'record',
					sample: 1,
					before: { k1: 'old', same1: 1, same2: 2, k2: 'remove-me' },
					after: [{ k1: 'new', same1: 1, same2: 2, k3: 'added' }],
					error: null
				})
			})
			await wrapper.vm.$nextTick()

			const recordCard = wrapper
				.findAll('.cursor-pointer')
				.find((el) => el.text().includes('Record #1'))
			await recordCard?.trigger('click')
			await wrapper.vm.$nextTick()

			const beforePane = wrapper.find('[data-testid="json-diff-pane-before"]')
			const afterPane = wrapper.find('[data-testid="json-diff-pane-after"]')
			expect(beforePane.exists()).toBe(true)
			expect(afterPane.exists()).toBe(true)
			expect(beforePane.classes()).toContain('relative')
			expect(afterPane.classes()).toContain('relative')

			const beforeEl = beforePane.element as HTMLElement
			const afterEl = afterPane.element as HTMLElement

			expect(beforePane.findAll('[data-diff-type="modified"]').length).toBeGreaterThan(0)
			expect(afterPane.findAll('[data-diff-type="modified"]').length).toBeGreaterThan(0)
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toBe('0 / 2 diffs')

			const diffToolbar = wrapper.find('[data-testid="preview-diff-toolbar"]')
			expect(diffToolbar.text()).toContain('Record #1')

			const nextBtn = wrapper.find('[data-testid="diff-next-btn"]')
			const prevBtn = wrapper.find('[data-testid="diff-prev-btn"]')

			await nextBtn.trigger('click')
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toBe('1 / 2 diffs')
			expect(beforeEl.scrollTop).toBe(afterEl.scrollTop)

			const activeRow = beforePane.find('[data-hunk-index="0"]')
			expect(activeRow.exists()).toBe(true)
			expect(activeRow.classes()).not.toContain('border-sky-500')
			const activeGutter = activeRow.find('span.sticky')
			expect(activeGutter.exists()).toBe(true)
			expect(activeGutter.classes()).toContain('border-sky-500')
			await nextBtn.trigger('click')
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toBe('2 / 2 diffs')
			expect(beforeEl.scrollTop).toBe(afterEl.scrollTop)
			await nextBtn.trigger('click')
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toBe('1 / 2 diffs')
			await prevBtn.trigger('click')
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toBe('2 / 2 diffs')
			expect(beforeEl.scrollTop).toBe(afterEl.scrollTop)

			// Programmatic jumpToDiff scroll must be ignored by handlePaneScroll before rAF reset
			beforeEl.scrollLeft = 99
			afterEl.scrollLeft = 10
			await beforePane.trigger('scroll')
			expect(afterEl.scrollLeft).toBe(10)

			await new Promise((resolve) => setTimeout(resolve, 25))
			beforeEl.scrollTop = 120
			beforeEl.scrollLeft = 45
			await beforePane.trigger('scroll')
			expect(afterEl.scrollTop).toBe(120)
			expect(afterEl.scrollLeft).toBe(45)

			await new Promise((resolve) => setTimeout(resolve, 25))
			afterEl.scrollTop = 200
			afterEl.scrollLeft = 80
			await afterPane.trigger('scroll')
			expect(beforeEl.scrollTop).toBe(200)
			expect(beforeEl.scrollLeft).toBe(80)

			const syncToggle = wrapper.find('[data-testid="sync-scroll-toggle"]')
			await syncToggle.trigger('click')
			expect(syncToggle.text()).toContain('OFF')

			await new Promise((resolve) => setTimeout(resolve, 25))
			beforeEl.scrollTop = 10
			beforeEl.scrollLeft = 5
			await beforePane.trigger('scroll')
			expect(afterEl.scrollTop).toBe(200)
			expect(afterEl.scrollLeft).toBe(80)

			// Clamps out-of-bounds selectedOutputIndex back to 0 so diff still computes against output[0]
			;(wrapper.vm as any).selectedOutputIndex = 5
			await wrapper.vm.$nextTick()
			expect(beforePane.findAll('[data-diff-type="unchanged"]').length).toBeGreaterThan(0)
			expect(wrapper.find('[data-testid="diff-counter"]').text()).toContain('/ 2 diffs')

			wrapper.unmount()
		} finally {
			vi.stubGlobal('WebSocket', OriginalWebSocket)
		}
	})

	it('tracks processor save states (saved, draft, unsaved) across load, edit, reorder, revert, delete, and saveGraph', async () => {
		const store = usePipelineBuildStore()
		const procNodeId = 'proc-state-node-1'

		vi.spyOn(pipelinesApi, 'getPipelineById').mockResolvedValue({
			success: true,
			data: {
				pipeline_id: 'pipe-state-1',
				canvases: [{ canvas_id: 'canvas-state-1' }]
			}
		} as any)
		vi.spyOn(pipelinesApi, 'getPipelineGraph').mockResolvedValue({
			success: true,
			data: {
				canvas_id: 'canvas-state-1',
				last_updated: '2026-10-22T10:00:00Z',
				graph: {
					nodes: [
						{
							node_id: procNodeId,
							kind: 'processor_group',
							position_x: 100,
							position_y: 100,
							data: { name: 'State Group', processors: [] }
						}
					],
					relations: []
				}
			}
		} as any)
		vi.spyOn(pipelinesApi, 'getPipelineNode').mockResolvedValue({
			success: true,
			data: {
				node_id: procNodeId,
				last_updated: '2026-10-22T10:00:00Z',
				kind: 'processor_group',
				data: {
					processors: [
						{
							processor_id: 'p-a',
							name: 'Alpha',
							adm_status: 1,
							config: { type: 'drop_attributes', config: { keys: { record: ['a'] } } }
						},
						{
							processor_id: 'p-b',
							name: 'Beta',
							adm_status: 1,
							config: { type: 'drop_attributes', config: { keys: { record: ['b'] } } }
						}
					]
				}
			}
		} as any)
		vi.spyOn(pipelinesApi, 'updatePipelineGraph').mockResolvedValue({
			success: true,
			data: { last_updated: '2026-10-22T10:05:00Z' }
		} as any)
		vi.spyOn(pipelinesApi, 'updatePipelineNode').mockResolvedValue({
			success: true,
			data: {}
		} as any)

		await store.loadBuilder('pipe-state-1', 'canvas-state-1')

		// Initially loaded processors are saved
		expect(store.getProcessorSaveState(procNodeId, 'p-a')).toBe('saved')
		expect(store.getProcessorSaveState(procNodeId, 'p-b')).toBe('saved')
		expect(store.hasUnsavedProcessorChanges(procNodeId)).toBe(false)

		// Adding a new processor marks it as draft
		store.addProcessorToGroup(procNodeId, {
			processor_id: 'p-c',
			name: 'Gamma',
			module: 'null',
			status: true,
			adm_status: 1,
			config: { type: 'null' }
		})
		expect(store.getProcessorSaveState(procNodeId, 'p-c')).toBe('draft')
		expect(store.hasUnsavedProcessorChanges(procNodeId)).toBe(true)

		// Editing a saved processor marks it as unsaved, reverting returns it to saved
		store.updateProcessorInGroup(procNodeId, 'p-a', { name: 'Alpha Edited' })
		expect(store.getProcessorSaveState(procNodeId, 'p-a')).toBe('unsaved')
		store.updateProcessorInGroup(procNodeId, 'p-a', { name: 'Alpha' })
		expect(store.getProcessorSaveState(procNodeId, 'p-a')).toBe('saved')

		// Toggling status marks it unsaved, toggling back returns it to saved
		store.toggleProcessorStatus(procNodeId, 'p-b')
		expect(store.getProcessorSaveState(procNodeId, 'p-b')).toBe('unsaved')
		store.toggleProcessorStatus(procNodeId, 'p-b')
		expect(store.getProcessorSaveState(procNodeId, 'p-b')).toBe('saved')

		// Reordering marks moved saved processors as unsaved
		store.reorderProcessorGroup(procNodeId, 0, 1)
		expect(store.getProcessorSaveState(procNodeId, 'p-a')).toBe('unsaved')
		expect(store.getProcessorSaveState(procNodeId, 'p-b')).toBe('unsaved')

		// Saving persists and updates snapshot so all become saved
		const saved = await store.saveGraph()
		expect(saved).toBe(true)
		expect(store.getProcessorSaveState(procNodeId, 'p-a')).toBe('saved')
		expect(store.getProcessorSaveState(procNodeId, 'p-b')).toBe('saved')
		expect(store.getProcessorSaveState(procNodeId, 'p-c')).toBe('saved')
		expect(store.hasUnsavedProcessorChanges(procNodeId)).toBe(false)

		// Deleting a saved processor marks the node as having unsaved changes
		store.removeProcessorFromGroup(procNodeId, 'p-c')
		expect(store.hasUnsavedProcessorChanges(procNodeId)).toBe(true)
	})

	it('does not mark canvas dirty when updateProcessorInGroup receives identical values', () => {
		const store = usePipelineBuildStore()
		const procNodeId = 'proc-noop-edit-1'
		store.nodes = [
			{
				id: procNodeId,
				node_id: procNodeId,
				type: 'processor',
				position: { x: 0, y: 0 },
				data: {
					name: 'Noop Group',
					processors: [
						{
							processor_id: 'p-1',
							name: 'Filter Step',
							module: 'attribute_filter',
							status: true,
							adm_status: 1,
							config: { type: 'attribute_filter', config: { match: { a: '1' } } }
						}
					]
				}
			} as any
		]
		store.isDirty = false

		store.updateProcessorInGroup(procNodeId, 'p-1', {
			name: 'Filter Step',
			module: 'attribute_filter',
			status: true,
			adm_status: 1,
			config: { type: 'attribute_filter', config: { match: { a: '1' } } }
		})
		expect(store.isDirty).toBe(false)

		store.updateProcessorInGroup(procNodeId, 'p-1', {
			name: 'Filter Step Renamed'
		})
		expect(store.isDirty).toBe(true)
	})

	it('bulk enables disabled processors and updates counts and dirty state', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode(100, 100, 'Bulk Enable Group')

		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Disabled 1',
			module: 'null',
			status: false,
			adm_status: 0
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-2',
			name: 'Disabled 2',
			module: 'null',
			status: false,
			adm_status: 0
		})
		store.isDirty = false

		store.bulkEnableProcessors(procNode.id, ['p-1', 'p-2'])

		expect(procNode.data.processors[0].status).toBe(true)
		expect(procNode.data.processors[0].adm_status).toBe(1)
		expect(procNode.data.processors[1].status).toBe(true)
		expect(procNode.data.processors[1].adm_status).toBe(1)
		expect(procNode.data.activeCount).toBe(2)
		expect(store.isDirty).toBe(true)
	})

	it('clears stale savedProcessorSnapshots entries on buildGraphRepresentation()', () => {
		const store = usePipelineBuildStore()
		store.savedProcessorSnapshots = {
			'stale-node-id': {
				'stale-proc-id': { index: 0, signature: '{}' }
			}
		}

		store.canvasGraph = {
			canvas_id: 'canvas-new',
			graph: {
				nodes: [
					{
						node_id: 'fresh-node-id',
						kind: 'processor_group',
						position_x: 100,
						position_y: 100,
						data: {
							name: 'Fresh Group',
							processors: [
								{
									processor_id: 'fresh-proc-id',
									name: 'Fresh Proc',
									adm_status: 1,
									config: { type: 'null' }
								}
							]
						}
					}
				],
				relations: []
			}
		} as any

		store.buildGraphRepresentation()

		expect(store.savedProcessorSnapshots['stale-node-id']).toBeUndefined()
		expect(store.savedProcessorSnapshots['fresh-node-id']?.['fresh-proc-id']).toBeDefined()
	})

	it('does not mark canvas dirty for no-op bulkEnable, bulkDisable, and bulkDelete calls', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode(100, 100, 'No-op Bulk Group')
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-enabled',
			name: 'Enabled Proc',
			module: 'null',
			status: true,
			adm_status: 1
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-disabled',
			name: 'Disabled Proc',
			module: 'null',
			status: false,
			adm_status: 0
		})
		store.isDirty = false

		store.bulkEnableProcessors(procNode.id, ['p-enabled', 'non-existent'])
		expect(store.isDirty).toBe(false)

		store.bulkDisableProcessors(procNode.id, ['p-disabled', 'non-existent'])
		expect(store.isDirty).toBe(false)

		store.bulkDeleteProcessors(procNode.id, [])
		expect(store.isDirty).toBe(false)

		store.bulkDeleteProcessors(procNode.id, ['non-existent'])
		expect(store.isDirty).toBe(false)
		expect(procNode.data.processors).toHaveLength(2)
	})

	it('does not mark canvas dirty for no-op toggleProcessorStatus and reorderProcessorGroup calls', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode(100, 100, 'No-op Status & Reorder Group')
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Proc 1',
			module: 'null',
			status: true,
			adm_status: 1
		})
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-2',
			name: 'Proc 2',
			module: 'null',
			status: false,
			adm_status: 0
		})
		store.isDirty = false

		store.toggleProcessorStatus(procNode.id, 'p-1', true)
		expect(store.isDirty).toBe(false)

		store.toggleProcessorStatus(procNode.id, 'p-2', false)
		expect(store.isDirty).toBe(false)

		store.reorderProcessorGroup(procNode.id, 0, 0)
		store.reorderProcessorGroup(procNode.id, -1, 1)
		store.reorderProcessorGroup(procNode.id, 0, 2)
		expect(store.isDirty).toBe(false)
		expect(procNode.data.processors.map((p: any) => p.processor_id)).toEqual(['p-1', 'p-2'])
	})

	it('updates status and marks canvas dirty when updateProcessorInGroup receives only adm_status', () => {
		const store = usePipelineBuildStore()
		const procNode = store.addProcessorNode(100, 100, 'Adm Status Only Group')
		store.addProcessorToGroup(procNode.id, {
			processor_id: 'p-1',
			name: 'Proc 1',
			module: 'null',
			status: true,
			adm_status: 1
		})
		store.isDirty = false

		store.updateProcessorInGroup(procNode.id, 'p-1', { adm_status: 0 })

		expect(store.isDirty).toBe(true)
		expect(procNode.data.processors[0].status).toBe(false)
		expect(procNode.data.processors[0].adm_status).toBe(0)
		expect(procNode.data.activeCount).toBe(0)
	})
})
