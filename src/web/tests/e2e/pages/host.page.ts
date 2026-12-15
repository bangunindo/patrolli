// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { Locator, Page } from '@playwright/test'
import { BasePage } from './base.page'

export class HostPage extends BasePage {
	readonly createHostButton: Locator
	readonly searchInput: Locator
	readonly filterSidebar: Locator
	readonly filtersToggleButton: Locator
	readonly minimizeSidebarButton: Locator
	readonly nodeFilterSelect: Locator
	readonly statusFilterInput: Locator
	readonly labelsFilterTrigger: Locator
	readonly resetFilterButton: Locator
	readonly applyFilterButton: Locator
	readonly sidebarResetFilterButton: Locator
	readonly table: Locator
	readonly tableRows: Locator
	readonly modalDialog: Locator
	readonly modalDetail: Locator
	readonly modalUnapplyTemplate: Locator
	readonly modalDeleteConfirm: Locator

	// Form fields
	readonly formNameInput: Locator
	readonly formClusterInput: Locator
	readonly formStatusSwitch: Locator
	readonly formAddLabelButton: Locator
	readonly formTemplateSelect: Locator
	readonly formSaveButton: Locator
	readonly formSaveCloneButton: Locator
	readonly formCancelButton: Locator
	readonly cloneWarningBanner: Locator

	constructor(page: Page) {
		super(page)

		this.createHostButton = page.getByRole('button', { name: /create host/i })
		this.searchInput = page.getByPlaceholder(/search by name/i)
		this.filterSidebar = page.getByRole('complementary', { name: /filters/i })
		this.filtersToggleButton = page
			.getByTestId('host-filter-toolbar')
			.getByRole('button', { name: /^filters/i })
		this.minimizeSidebarButton = this.filterSidebar.getByRole('button', {
			name: /^minimize$/i
		})
		this.nodeFilterSelect = this.filterSidebar.getByPlaceholder(/all nodes/i)
		this.statusFilterInput = this.filterSidebar.getByPlaceholder(/all status/i)
		this.labelsFilterTrigger = this.filterSidebar.getByRole('button', {
			name: /^labels$/i
		})
		this.resetFilterButton = page
			.getByTestId('host-filter-toolbar')
			.getByRole('button', { name: /^reset$/i })
		this.applyFilterButton = this.filterSidebar.getByRole('button', { name: /^apply$/i })
		this.sidebarResetFilterButton = this.filterSidebar.getByRole('button', { name: /^reset$/i })
		this.table = page.locator('table')
		this.tableRows = page.locator('table tbody tr')
		this.modalDialog = page.locator('[role="dialog"]:not([data-testid="filter-sidebar-sheet"])')
		this.modalDetail = this.modalDialog.filter({ hasText: /read one host/i })
		this.modalUnapplyTemplate = this.modalDialog.filter({
			hasText: /unlink templates confirmation/i
		})
		this.modalDeleteConfirm = this.modalDialog.filter({ hasText: /delete host/i })

		this.formNameInput = page.getByPlaceholder(/name of hosts/i)
		this.formClusterInput = page.locator('.app-input-cluster [tabindex="0"]')
		this.formStatusSwitch = this.modalDialog.getByRole('switch')
		this.formAddLabelButton = page.getByRole('button', { name: /add label/i })
		this.formTemplateSelect = this.modalDialog
			.locator('div:has(> label:has-text("Templates")) .select-trigger')
			.first()
		this.formSaveButton = this.modalDialog.getByRole('button', { name: /^save$/i })
		this.formSaveCloneButton = this.modalDialog.getByRole('button', { name: /^save clone$/i })
		this.formCancelButton = this.modalDialog.getByRole('button', { name: /^cancel$/i })
		this.cloneWarningBanner = this.modalDialog.locator('[role="alert"]')
	}

	async gotoHosts() {
		await this.goto('/configuration/host')
		await this.page.waitForSelector('header nav, table', { state: 'visible', timeout: 15_000 })
	}

	async openCreateModal() {
		await this.createHostButton.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 10_000 })
	}

	async fillHostName(name: string) {
		await this.formNameInput.fill(name)
	}

	async setStatus(active: boolean) {
		const isChecked = (await this.formStatusSwitch.getAttribute('aria-checked')) === 'true'
		if (isChecked !== active) {
			await this.formStatusSwitch.click()
		}
	}

	async addLabel(key: string, value: string) {
		await this.formAddLabelButton.click()
		const keyInputs = this.modalDialog.getByPlaceholder('Key')
		const valInputs = this.modalDialog.getByPlaceholder('Value')
		const lastIndex = (await keyInputs.count()) - 1
		if (lastIndex >= 0) {
			const keyInput = keyInputs.nth(lastIndex)
			const valInput = valInputs.nth(lastIndex)
			await keyInput.fill(key)
			await keyInput.dispatchEvent('input')
			await valInput.fill(value)
			await valInput.dispatchEvent('input')
			await valInput.blur()
		}
	}

	async selectTemplate(templateName: string) {
		await this.formTemplateSelect.click()
		await this.clusterDropdownTeleport.waitFor({ state: 'visible', timeout: 5_000 })
		const option = this.clusterOptions.filter({ hasText: templateName }).first()
		await option.click()
		// Close dropdown by clicking trigger again (not Escape to avoid closing parent dialog)
		await this.formTemplateSelect.click()
	}

	async getAvailableTemplateCount(): Promise<number> {
		await this.formTemplateSelect.click()
		let count = 0
		try {
			await this.clusterDropdownTeleport.waitFor({ state: 'visible', timeout: 3_000 })
			count = await this.clusterOptions.count()
		} catch {
			count = 0
		}
		await this.formTemplateSelect.click()
		return count
	}

	async selectFirstTemplate(): Promise<string> {
		await this.formTemplateSelect.click()
		await this.clusterDropdownTeleport.waitFor({ state: 'visible', timeout: 5_000 })
		const firstOption = this.clusterOptions.first()
		const templateText = (await firstOption.textContent())?.trim() || ''
		await firstOption.click()
		await this.formTemplateSelect.click()
		return templateText
	}

	async deselectFirstTemplate() {
		await this.formTemplateSelect.click()
		await this.clusterDropdownTeleport.waitFor({ state: 'visible', timeout: 5_000 })
		const firstOption = this.clusterOptions.first()
		await firstOption.click()
		await this.formTemplateSelect.click()
	}

	async submitForm() {
		await this.formSaveButton.click()
	}

	async submitClone() {
		await this.formSaveCloneButton.click()
	}

	async getRowByName(name: string): Promise<Locator> {
		return this.tableRows.filter({ hasText: name }).first()
	}

	async searchHost(query: string) {
		const currentVal = await this.searchInput.inputValue()
		if (currentVal === query) {
			await this.table.waitFor({ state: 'visible' })
			return
		}

		const searchPromise = this.page
			.waitForResponse(
				(res) => {
					try {
						const url = new URL(res.url())
						return (
							url.pathname.includes('/api/hosts') &&
							url.searchParams.get('name') === query &&
							res.status() < 400
						)
					} catch {
						return false
					}
				},
				{ timeout: 10_000 }
			)
			.catch(() => null)
		await this.searchInput.fill(query)
		await searchPromise
		await this.table.waitFor({ state: 'visible' })
	}

	async clearSearch() {
		const currentVal = await this.searchInput.inputValue()
		if (!currentVal) {
			await this.table.waitFor({ state: 'visible' })
			return
		}

		const clearPromise = this.page
			.waitForResponse(
				(res) => {
					try {
						const url = new URL(res.url())
						return (
							url.pathname.includes('/api/hosts') &&
							!url.searchParams.get('name') &&
							res.status() < 400
						)
					} catch {
						return false
					}
				},
				{ timeout: 10_000 }
			)
			.catch(() => null)
		await this.searchInput.fill('')
		await clearPromise
		await this.table.waitFor({ state: 'visible' })
	}

	async openRowMenu(hostName: string) {
		const row = await this.getRowByName(hostName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionMenuBtn = row.locator('button').last()
		await actionMenuBtn.click()
	}

	async openDetail(hostName: string) {
		await this.openRowMenu(hostName)
		const viewDetailItem = this.page.getByRole('menuitem', { name: /view detail/i })
		await viewDetailItem.click()
		await this.modalDetail.waitFor({ state: 'visible', timeout: 10_000 })
	}

	async openEdit(hostName: string) {
		await this.openRowMenu(hostName)
		const editItem = this.page.getByRole('menuitem', { name: /edit host/i })
		await editItem.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 10_000 })
	}

	async openClone(hostName: string) {
		await this.openRowMenu(hostName)
		const cloneItem = this.page.getByRole('menuitem', { name: /clone host/i })
		await cloneItem.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 10_000 })
	}

	async deleteHost(hostName: string) {
		await this.openRowMenu(hostName)
		const deleteItem = this.page.getByRole('menuitem', { name: /delete host/i })
		await deleteItem.click()
		await this.modalDeleteConfirm.waitFor({ state: 'visible', timeout: 10_000 })
		const confirmBtn = this.modalDeleteConfirm.getByRole('button', { name: /delete/i })
		await confirmBtn.click()
		await this.modalDeleteConfirm.waitFor({ state: 'hidden', timeout: 10_000 })
	}

	async confirmUnapplyTemplate(keepItems: boolean = false) {
		await this.modalUnapplyTemplate.waitFor({ state: 'visible', timeout: 10_000 })
		const radioOption = this.modalUnapplyTemplate.locator(
			`input[type="radio"][value="${keepItems}"]`
		)
		if (await radioOption.isVisible()) {
			await radioOption.check()
		}
		const updateBtn = this.modalUnapplyTemplate.getByRole('button', { name: /^update$/i })
		await updateBtn.click()
		await this.modalUnapplyTemplate.waitFor({ state: 'hidden', timeout: 10_000 })
	}

	async selectStatusFilter(label: 'Active' | 'Inactive') {
		await this.statusFilterInput.click()
		const option = this.page.getByRole('option', { name: new RegExp(`^${label}$`, 'i') })
		await option.waitFor({ state: 'visible', timeout: 5_000 })
		await option.click()
	}

	async applyLabelsFilter(key: string, value: string) {
		await this.labelsFilterTrigger.click()
		const popover = this.page.locator('[data-reka-popper-content-wrapper]').last()
		await popover.waitFor({ state: 'visible', timeout: 5_000 })
		await popover.getByPlaceholder('Key').last().fill(key)
		await popover.getByPlaceholder('Value').last().fill(value)
		await popover.getByRole('button', { name: /^apply$/i }).click()
		await popover.waitFor({ state: 'hidden', timeout: 5_000 })
	}

	async applySidebarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/hosts') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.applyFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}

	async resetSidebarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/hosts') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.sidebarResetFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}
}
