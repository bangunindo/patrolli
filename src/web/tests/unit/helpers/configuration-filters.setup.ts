// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

export const mockRoute = reactive({
	query: {} as Record<string, any>,
	params: {} as Record<string, any>,
	path: '/configuration/item'
})

export const mockReplace = vi.fn(async ({ query }: { query: Record<string, any> }) => {
	mockRoute.query = { ...query }
})

export const globalStubs = {
	AppLayoutPageContainer: { template: '<div><slot /></div>' },
	AppLayoutPageHeader: { template: '<div><slot /><slot name="actions" /></div>' },
	UiButton: { template: '<button><slot /></button>' },
	UiBadge: { template: '<span><slot /></span>' },
	UiIcon: { template: '<span class="icon-stub" />' },
	UiInput: { template: '<input />' },
	UiDropdownMenu: { template: '<div class="dropdown"><slot /></div>' },
	UiDropdownMenuTrigger: { template: '<div><slot /></div>' },
	UiDropdownMenuContent: { template: '<div class="dropdown-content"><slot /></div>' },
	UiDropdownMenuItem: { template: '<div><slot /></div>' },
	UiDropdownMenuSeparator: { template: '<hr />' },
	AppTable: { template: '<div class="app-table-stub" />' },
	AppInputCluster: { template: '<div class="cluster-input-stub" />' },
	AppInputHost: { template: '<div class="host-input-stub" />' },
	DynamicZodForm: { template: '<div><slot name="field:host_id" /></div>' },
	ModalDetail: { template: '<div class="modal-detail-stub" />' },
	ModalEndpointForm: { template: '<div class="modal-endpoint-form-stub" />' },
	ModalHostForm: { template: '<div class="modal-host-form-stub" />' },
	ModalItemsForm: { template: '<div class="modal-items-form-stub" />' },
	ModalItemsTemplateForm: { template: '<div class="modal-items-template-form-stub" />' },
	ModalListenerForm: { template: '<div class="modal-listener-form-stub" />' },
	ModalSinkForm: { template: '<div class="modal-sink-form-stub" />' },
	ModalTemplateForm: { template: '<div class="modal-template-form-stub" />' },
	ModalForm: { template: '<div class="modal-form-stub" />' },
	ToggleTemplate: { template: '<div class="toggle-template-stub" />' },
	'endpoint-table': { template: '<div class="endpoint-table-stub" />' },
	'listener-table': { template: '<div class="listener-table-stub" />' },
	'items-table': { template: '<div class="items-table-stub" />' },
	'sink-table': { template: '<div class="sink-table-stub" />' },
	'template-table': { template: '<div class="template-table-stub" />' },
	'template-items-table': { template: '<div class="template-items-table-stub" />' },
	'pipeline-table': { template: '<div class="pipeline-table-stub" />' },
	'modal-form': { template: '<div class="modal-form-stub" />' },
	UserStatsCards: { template: '<div class="user-stats-stub" />' },
	UserToolbar: { template: '<div class="user-toolbar-stub" />' },
	UserTable: { template: '<div class="user-table-stub" />' },
	ModalUserDetail: { template: '<div class="modal-user-detail-stub" />' },
	ModalUserForm: { template: '<div class="modal-user-form-stub" />' },
	ModalDeleteUser: { template: '<div class="modal-delete-user-stub" />' },
	'config-drawer': { template: '<div class="drawer-stub" />' },
	stats: { template: '<div class="stats-stub" />' },
	teleport: true
}

export function createHttpServiceMock() {
	return {
		httpService: {
			get: vi.fn().mockResolvedValue({
				status_code: 200,
				success: true,
				data: {
					endpoints: [],
					listeners: [],
					items: [],
					processors: [],
					sinks: [],
					hosts: [],
					nodes: [],
					templates: [],
					total: 0
				}
			}),
			post: vi.fn(),
			put: vi.fn(),
			delete: vi.fn()
		}
	}
}

export function createHostsApiMock() {
	return {
		default: {
			getHosts: vi.fn().mockResolvedValue({
				status_code: 200,
				success: true,
				data: {
					hosts: [
						{ host_id: 'host-1', name: 'Host Alpha' },
						{ host_id: 'host-2', name: 'Host Beta' }
					]
				}
			})
		}
	}
}

export function resetConfigurationFilterTestContext(): ReturnType<typeof createPinia> {
	const pinia = createPinia()
	setActivePinia(pinia)
	mockRoute.query = {}
	mockRoute.params = {}
	mockRoute.path = '/configuration/item'
	vi.restoreAllMocks()
	vi.clearAllMocks()
	return pinia
}
