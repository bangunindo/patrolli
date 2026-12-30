// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { BasePage } from './base.page'

export class ItemsPage extends BasePage {
	readonly createItemButton: Locator
	readonly searchInput: Locator
	readonly filterSidebar: Locator
	readonly filterSidebarSheet: Locator
	readonly filtersToggleButton: Locator
	readonly minimizeSidebarButton: Locator
	readonly statusFilterInput: Locator
	readonly healthFilterInput: Locator
	readonly nodeFilterInput: Locator
	readonly typeFilterInput: Locator
	readonly hostFilterInput: Locator
	readonly endpointFilterInput: Locator
	readonly listenerFilterInput: Locator
	readonly templateFilterInput: Locator
	readonly labelsFilterTrigger: Locator
	readonly resetFilterButton: Locator
	readonly applyFilterButton: Locator
	readonly sidebarResetFilterButton: Locator
	readonly table: Locator
	readonly tableRows: Locator
	readonly modalDialog: Locator
	readonly modalDetail: Locator
	readonly modalDeleteConfirm: Locator
	readonly drawer: Locator
	readonly drawerCloseButton: Locator

	// Form fields
	readonly formNameInput: Locator
	readonly formHostTrigger: Locator
	readonly formEndpointTrigger: Locator
	readonly formScheduleInput: Locator
	readonly formTimeoutInput: Locator
	readonly formOidInput: Locator
	readonly formSaveButton: Locator
	readonly formSaveCloneButton: Locator
	readonly formCancelButton: Locator
	readonly cloneWarningBanner: Locator

	// Select Host Dialog
	readonly selectHostDialog: Locator
	readonly selectHostSearchInput: Locator
	readonly selectHostApplyButton: Locator

	// Select Endpoint Dialog
	readonly selectEndpointDialog: Locator
	readonly selectEndpointSearchInput: Locator
	readonly selectEndpointApplyButton: Locator

	constructor(page: Page) {
		super(page)

		this.createItemButton = page.getByRole('button', { name: /create item for host/i })
		this.searchInput = page.getByPlaceholder(/search by name/i)
		this.filterSidebar = page.getByRole('complementary', { name: /filters/i })
		this.filterSidebarSheet = page.getByTestId('filter-sidebar-sheet')
		this.filtersToggleButton = page
			.getByTestId('items-filter-toolbar')
			.getByRole('button', { name: /^filters/i })
		this.minimizeSidebarButton = this.filterSidebar.getByRole('button', {
			name: /^minimize$/i
		})
		this.statusFilterInput = this.filterSidebar.getByPlaceholder(/all status/i)
		this.healthFilterInput = this.filterSidebar.getByPlaceholder(/all health/i)
		this.nodeFilterInput = this.filterSidebar.getByPlaceholder(/all nodes/i)
		this.typeFilterInput = this.filterSidebar.getByPlaceholder(/all types/i)
		this.hostFilterInput = this.filterSidebar.getByPlaceholder(/all hosts/i)
		this.endpointFilterInput = this.filterSidebar.getByPlaceholder(/all endpoints/i)
		this.listenerFilterInput = this.filterSidebar.getByPlaceholder(/all listeners/i)
		this.templateFilterInput = this.filterSidebar.getByPlaceholder(/all templates/i)
		this.labelsFilterTrigger = this.filterSidebar.getByRole('button', {
			name: /^labels$/i
		})
		this.resetFilterButton = page
			.getByTestId('items-filter-toolbar')
			.getByRole('button', { name: /^reset$/i })
		this.applyFilterButton = this.filterSidebar.getByRole('button', { name: /^apply$/i })
		this.sidebarResetFilterButton = this.filterSidebar.getByRole('button', { name: /^reset$/i })
		this.table = page.locator('table')
		this.tableRows = page.locator('table tbody tr')
		this.modalDialog = page.locator('[role="dialog"]:not([data-testid="filter-sidebar-sheet"])')
		this.modalDetail = this.modalDialog.filter({ hasText: /read one item/i })
		this.modalDeleteConfirm = this.modalDialog.filter({
			has: page.getByRole('heading', { name: /^delete$/i })
		})

		this.drawer = page.locator('aside[aria-label="Item Statistics"]')
		this.drawerCloseButton = this.drawer.getByRole('button', { name: /^close$/i }).last()

		this.formNameInput = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("Name")') })
			.locator('input')
		this.formHostTrigger = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("Host")') })
			.locator('.cursor-pointer')
			.first()
		this.formEndpointTrigger = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("Endpoint")') })
			.locator('.cursor-pointer')
			.first()
		this.formScheduleInput = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("Schedule")') })
			.locator('input')
		this.formTimeoutInput = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("Timeout")') })
			.locator('input')
		this.formOidInput = page
			.locator('#item-form')
			.locator('div.space-y-1\\.5')
			.filter({ has: page.locator('label:has-text("OID")') })
			.locator('input')
		this.formSaveButton = page.locator('#item-form').getByRole('button', { name: /^save$/i })
		this.formSaveCloneButton = page
			.locator('#item-form')
			.getByRole('button', { name: /^save clone$/i })
		this.formCancelButton = page
			.locator('#item-form')
			.getByRole('button', { name: /^cancel$/i })
		this.cloneWarningBanner = this.modalDialog.locator('[role="alert"]')

		this.selectHostDialog = this.modalDialog.filter({
			has: page.getByRole('heading', { name: /select host/i })
		})
		this.selectHostSearchInput = this.selectHostDialog.getByPlaceholder(/search by host name/i)
		this.selectHostApplyButton = this.selectHostDialog.getByRole('button', { name: /^apply$/i })

		this.selectEndpointDialog = this.modalDialog.filter({
			has: page.getByRole('heading', { name: /select endpoint/i })
		})
		this.selectEndpointSearchInput =
			this.selectEndpointDialog.getByPlaceholder(/search by endpoint name/i)
		this.selectEndpointApplyButton = this.selectEndpointDialog.getByRole('button', {
			name: /^apply$/i
		})
	}

	async gotoItems(clusterName: string = 'patrolli') {
		await this.goto(`/configuration/item?cluster=${clusterName}`)
		await this.page.waitForLoadState('domcontentloaded')
		await this.createItemButton.waitFor({ state: 'visible', timeout: 30_000 })
	}

	async openCreateModal() {
		await this.createItemButton.click()
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async selectHost(hostName: string) {
		await this.formHostTrigger.click()
		await this.selectHostDialog.waitFor({ state: 'visible', timeout: 10_000 })

		if (await this.selectHostSearchInput.isVisible()) {
			const currentVal = await this.selectHostSearchInput.inputValue()
			if (currentVal !== hostName) {
				const searchPromise = this.page
					.waitForResponse(
						(resp) => {
							try {
								const url = new URL(resp.url())
								return (
									url.pathname.includes('/api/hosts') &&
									url.searchParams.get('name') === hostName &&
									resp.status() < 400
								)
							} catch {
								return false
							}
						},
						{ timeout: 10_000 }
					)
					.catch(() => null)
				await this.selectHostSearchInput.fill(hostName)
				await searchPromise
			}
		}

		const hostRow = this.selectHostDialog
			.locator('table tbody tr')
			.filter({ hasText: hostName })
			.first()
		await hostRow.waitFor({ state: 'visible', timeout: 10_000 })

		const checkbox = hostRow.locator('button[role="checkbox"]').first()
		await checkbox.scrollIntoViewIfNeeded()
		await checkbox.click()
		await expect(checkbox).toHaveAttribute('data-state', 'checked', { timeout: 5_000 })
		await expect(hostRow).toHaveClass(/is-selected/, { timeout: 5_000 })

		await this.selectHostApplyButton.click()
		await this.selectHostDialog.waitFor({ state: 'hidden', timeout: 10_000 })
		await expect(this.formHostTrigger).toContainText('( 1 /', { timeout: 10_000 })
	}

	async selectEndpoint(endpointName: string) {
		await this.formEndpointTrigger.click()
		await this.selectEndpointDialog.waitFor({ state: 'visible', timeout: 10_000 })

		if (await this.selectEndpointSearchInput.isVisible()) {
			const currentVal = await this.selectEndpointSearchInput.inputValue()
			if (currentVal !== endpointName) {
				const searchPromise = this.page
					.waitForResponse(
						(resp) => {
							try {
								const url = new URL(resp.url())
								return (
									url.pathname.includes('/api/endpoints') &&
									url.searchParams.get('name') === endpointName &&
									resp.status() < 400
								)
							} catch {
								return false
							}
						},
						{ timeout: 10_000 }
					)
					.catch(() => null)
				await this.selectEndpointSearchInput.fill(endpointName)
				await searchPromise
			}
		}

		const epRow = this.selectEndpointDialog
			.locator('table tbody tr')
			.filter({ hasText: endpointName })
			.first()
		await epRow.waitFor({ state: 'visible', timeout: 10_000 })

		const checkbox = epRow.locator('button[role="checkbox"]').first()
		await checkbox.scrollIntoViewIfNeeded()
		await checkbox.click()
		await expect(checkbox).toHaveAttribute('data-state', 'checked', { timeout: 5_000 })
		await expect(epRow).toHaveClass(/is-selected/, { timeout: 5_000 })

		await this.selectEndpointApplyButton.click()
		await this.selectEndpointDialog.waitFor({ state: 'hidden', timeout: 10_000 })
		await expect(this.formEndpointTrigger).toContainText('( 1 /', { timeout: 10_000 })
	}

	async fillItemForm(data: { name?: string; schedule?: string; timeout?: string; oid?: string }) {
		if (data.name !== undefined) {
			await this.formNameInput.fill(data.name)
			await this.formNameInput.dispatchEvent('input')
			await this.formNameInput.blur()
		}
		if (data.schedule !== undefined) {
			await this.formScheduleInput.fill(data.schedule)
			await this.formScheduleInput.dispatchEvent('input')
			await this.formScheduleInput.blur()
		}
		if (data.timeout !== undefined) {
			await this.formTimeoutInput.fill(data.timeout)
			await this.formTimeoutInput.dispatchEvent('input')
			await this.formTimeoutInput.blur()
		}
		if (data.oid !== undefined) {
			await this.formOidInput.fill(data.oid)
			await this.formOidInput.dispatchEvent('input')
			await this.formOidInput.blur()
		}
	}

	async submitForm() {
		await this.formSaveButton.click()
	}

	async submitClone() {
		await this.formSaveCloneButton.click()
	}

	async cancelForm() {
		await this.formCancelButton.click()
		await this.modalDialog.waitFor({ state: 'hidden', timeout: 5_000 })
	}

	async searchItem(name: string) {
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
							url.pathname.includes('/api/items') &&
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
							url.pathname.includes('/api/items') &&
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

	async openDetail(itemName: string) {
		const row = await this.getRowByName(itemName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const detailOption = this.page.getByRole('menuitem', { name: /view detail/i })
		await detailOption.waitFor({ state: 'visible', timeout: 5_000 })
		await detailOption.click()
		await this.modalDetail.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async openStats(itemName: string) {
		const row = await this.getRowByName(itemName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const statsOption = this.page.getByRole('menuitem', { name: /view stats/i })
		await statsOption.waitFor({ state: 'visible', timeout: 5_000 })
		const itemFetchPromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items/') && res.status() === 200,
			{ timeout: 10_000 }
		)
		await statsOption.click()
		await itemFetchPromise
		await this.drawer.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async closeDrawer() {
		await this.drawerCloseButton.click()
		await this.drawer.waitFor({ state: 'hidden', timeout: 5_000 })
	}

	async openEdit(itemName: string) {
		const row = await this.getRowByName(itemName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const editOption = this.page.getByRole('menuitem', { name: /edit item/i })
		await editOption.waitFor({ state: 'visible', timeout: 5_000 })
		const itemFetchPromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items/') && res.status() === 200,
			{ timeout: 10_000 }
		)
		await editOption.click()
		await itemFetchPromise
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async openClone(itemName: string) {
		const row = await this.getRowByName(itemName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const cloneOption = this.page.getByRole('menuitem', { name: /clone item/i })
		await cloneOption.waitFor({ state: 'visible', timeout: 5_000 })
		const itemFetchPromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items/') && res.status() === 200,
			{ timeout: 10_000 }
		)
		await cloneOption.click()
		await itemFetchPromise
		await this.modalDialog.waitFor({ state: 'visible', timeout: 5_000 })
	}

	async deleteItem(itemName: string) {
		const row = await this.getRowByName(itemName)
		await row.waitFor({ state: 'visible', timeout: 10_000 })
		const actionButton = row.locator('button').last()
		await actionButton.click()

		const deleteOption = this.page.getByRole('menuitem', { name: /delete item/i })
		await deleteOption.waitFor({ state: 'visible', timeout: 5_000 })
		await deleteOption.click()
		await this.modalDeleteConfirm.waitFor({ state: 'visible', timeout: 5_000 })

		const confirmDeleteBtn = this.modalDeleteConfirm.getByRole('button', { name: /^delete$/i })
		await confirmDeleteBtn.click()
		await this.modalDeleteConfirm.waitFor({ state: 'hidden', timeout: 15_000 })
	}

	async selectStatusFilter(
		label: 'Active' | 'Inactive',
		container: Locator = this.filterSidebar
	) {
		await container.getByPlaceholder(/all status/i).click()
		const option = this.page.getByRole('option', { name: new RegExp(`^${label}$`, 'i') })
		await option.waitFor({ state: 'visible', timeout: 5_000 })
		await option.click()
	}

	async applyLabelsFilter(key: string, value: string, container: Locator = this.filterSidebar) {
		await container.getByRole('button', { name: /^labels$/i }).click()
		const popover = this.page.locator('[data-reka-popper-content-wrapper]').last()
		await popover.waitFor({ state: 'visible', timeout: 5_000 })
		await popover.getByPlaceholder('Key').last().fill(key)
		await popover.getByPlaceholder('Value').last().fill(value)
		await popover.getByRole('button', { name: /^apply$/i }).click()
		await popover.waitFor({ state: 'hidden', timeout: 5_000 })
	}

	async applySidebarFilters(container: Locator = this.filterSidebar) {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await container.getByRole('button', { name: /^apply$/i }).click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}

	async resetSidebarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.sidebarResetFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}

	async resetToolbarFilters() {
		const responsePromise = this.page.waitForResponse(
			(res) => res.url().includes('/api/items') && res.status() < 400,
			{ timeout: 10_000 }
		)
		await this.resetFilterButton.click()
		await responsePromise
		await this.table.waitFor({ state: 'visible' })
	}
}
