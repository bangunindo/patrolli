// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { Locator, Page } from '@playwright/test'
import { BasePage } from './base.page'

export class ListenerPage extends BasePage {
	readonly createListenerButton: Locator
	readonly searchInput: Locator
	readonly filterSidebar: Locator
	readonly filtersToggleButton: Locator
	readonly minimizeSidebarButton: Locator
	readonly statusFilterInput: Locator
	readonly typeFilterInput: Locator
	readonly labelsFilterTrigger: Locator
	readonly resetFilterButton: Locator
	readonly applyFilterButton: Locator
	readonly sidebarResetFilterButton: Locator
	readonly table: Locator
	readonly tableRows: Locator
	readonly modalDialog: Locator
	readonly modalDetail: Locator
	readonly modalDeleteConfirm: Locator

	// Form fields
	readonly formNameInput: Locator
	readonly formClusterInput: Locator
	readonly formStatusSwitch: Locator
	readonly formTypeSelect: Locator
	readonly formSaveButton: Locator
	readonly formSaveCloneButton: Locator
	readonly formCancelButton: Locator
	readonly cloneWarningBanner: Locator

	constructor(page: Page) {
		super(page)

		this.createListenerButton = page.getByRole('button', { name: /create listener/i })
		this.searchInput = page.getByPlaceholder(/search by name/i)
		this.filterSidebar = page.getByRole('complementary', { name: /filters/i })
		this.filtersToggleButton = page
			.getByTestId('listener-filter-toolbar')
			.getByRole('button', { name: /^filters/i })
		this.minimizeSidebarButton = this.filterSidebar.getByRole('button', {
			name: /^minimize$/i
		})
		this.statusFilterInput = this.filterSidebar.getByPlaceholder(/all status/i)
		this.typeFilterInput = this.filterSidebar.getByPlaceholder(/all types/i)
		this.labelsFilterTrigger = this.filterSidebar.getByRole('button', {
			name: /^labels$/i
		})
		this.resetFilterButton = page
			.getByTestId('listener-filter-toolbar')
			.getByRole('button', { name: /^reset$/i })
		this.applyFilterButton = this.filterSidebar.getByRole('button', { name: /^apply$/i })
		this.sidebarResetFilterButton = this.filterSidebar.getByRole('button', { name: /^reset$/i })
		this.table = page.locator('table')
		this.tableRows = page.locator('table tbody tr')
		this.modalDialog = page.locator('[role="dialog"]:not([data-testid="filter-sidebar-sheet"])')
		this.modalDetail = this.modalDialog.filter({ hasText: /read one listener/i })
		this.modalDeleteConfirm = this.modalDialog.filter({ hasText: /delete listener/i })

		this.formNameInput = page.getByPlaceholder(/name of listener/i)
		this.formClusterInput = page.locator('.app-input-cluster [tabindex="0"]')
		this.formStatusSwitch = this.modalDialog.getByRole('switch').first()
		this.formTypeSelect = this.modalDialog
			.locator('div:has(> label:has-text("Listener Type")) .select-trigger')
			.first()
		this.formSaveButton = this.modalDialog.getByRole('button', { name: /^save$/i })
		this.formSaveCloneButton = this.modalDialog.getByRole('button', { name: /^save clone$/i })
		this.formCancelButton = this.modalDialog.getByRole('button', { name: /^cancel$/i })
		this.cloneWarningBanner = this.modalDialog.locator('[role="alert"]')
	}

	async gotoListeners() {
		await this.goto('/configuration/listener')
		await this.page.waitForLoadState('domcontentloaded')
		await this.createListenerButton.waitFor({ state: 'visible', timeout: 30_000 })
	}

	async openCreateModal() {
		await this.createListenerButton.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async fillListenerName(name: string) {
		await this.formNameInput.fill(name)
		await this.formNameInput.dispatchEvent('input')
		await this.formNameInput.blur()
	}

	async submitForm() {
		await this.formSaveButton.click()
	}

	async submitClone() {
		await this.formSaveCloneButton.click()
	}

	async searchListener(name: string) {
		const currentVal = await this.searchInput.inputValue()
		if (currentVal === name) {
			await this.table.waitFor({ state: 'visible' })
			return
		}

		const searchPromise = this.page
			.waitForResponse(
				(res) => {
					try {
						const url = new URL(res.url())
						return (
							url.pathname.includes('/api/listeners') &&
							url.searchParams.get('name') === name &&
							res.status() < 400
						)
					} catch {
						return false
					}
				},
				{ timeout: 10_000 }
			)
			.catch(() => null)
		await this.searchInput.fill(name)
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
							url.pathname.includes('/api/listeners') &&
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

	async getRowByName(name: string): Promise<Locator> {
		return this.tableRows.filter({ hasText: name }).first()
	}

	async openDetail(listenerName: string) {
		const row = await this.getRowByName(listenerName)
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const detailOption = this.page.getByRole('menuitem', { name: /view detail/i })
		await detailOption.click()
		await this.modalDetail.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async openEdit(listenerName: string) {
		const row = await this.getRowByName(listenerName)
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const editOption = this.page.getByRole('menuitem', { name: /edit listener/i })
		await editOption.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async openClone(listenerName: string) {
		const row = await this.getRowByName(listenerName)
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const cloneOption = this.page.getByRole('menuitem', { name: /clone listener/i })
		await cloneOption.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async deleteListener(listenerName: string) {
		const row = await this.getRowByName(listenerName)
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const deleteOption = this.page.getByRole('menuitem', { name: /delete listener/i })
		await deleteOption.click()
		await this.modalDeleteConfirm.waitFor({ state: 'visible', timeout: 5_000 })

		const confirmDeleteBtn = this.modalDeleteConfirm.getByRole('button', { name: /^delete$/i })
		await confirmDeleteBtn.click()
		await this.modalDeleteConfirm.waitFor({ state: 'hidden', timeout: 15_000 })
	}

	async selectStatusFilter(label: 'Active' | 'Inactive') {
		await this.statusFilterInput.click()
		const option = this.page.getByRole('option', { name: new RegExp(`^${label}$`, 'i') })
		await option.waitFor({ state: 'visible', timeout: 5_000 })
		await option.click()
	}

	async selectTypeFilter(label: string) {
		await this.typeFilterInput.click()
		const option = this.page.getByRole('option', { name: new RegExp(`^${label}$`, 'i') })
		await option.waitFor({ state: 'visible', timeout: 5_000 })
		await option.click()
		await this.page.keyboard.press('Escape')
	}

	async applySidebarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/listeners') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.applyFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}

	async resetSidebarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/listeners') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.sidebarResetFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}
}
