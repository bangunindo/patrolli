// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { test, expect, STORAGE_STATE } from '../../fixtures/test-fixtures'

test.describe('Configuration Management - Listeners', () => {
	test.describe('Authenticated Session (Multi-Cluster)', () => {
		test('renders listeners page with table, search, and action header @smoke', async ({
			listenerPage
		}) => {
			await listenerPage.gotoListeners()

			await expect(listenerPage.createListenerButton).toBeVisible()
			await expect(listenerPage.searchInput).toBeVisible()
			await expect(listenerPage.table).toBeVisible()
		})

		test('validates required fields in create listener form and handles modal cancel', async ({
			listenerPage
		}) => {
			await listenerPage.gotoListeners()
			await listenerPage.openCreateModal()

			await expect(listenerPage.modalDialog).toBeVisible()
			await expect(listenerPage.formSaveButton).toBeVisible()

			// Attempt saving without required name: validation keeps dialog open
			await listenerPage.submitForm()
			await expect(listenerPage.modalDialog).toBeVisible()

			// Dismiss dialog via cancel button
			await listenerPage.formCancelButton.click()
			await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 10_000 })
		})

		test('creates, views detail, edits, and deletes a listener lifecycle', async ({
			listenerPage,
			apiHelper
		}) => {
			const listenerName = `e2e-ls-${Date.now()}`
			const updatedListenerName = `${listenerName}-mod`

			try {
				await listenerPage.gotoListeners()
				await listenerPage.openCreateModal()
				await listenerPage.fillListenerName(listenerName)
				await listenerPage.submitForm()
				await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await listenerPage.searchListener(listenerName)
				const listenerRow = await listenerPage.getRowByName(listenerName)
				await expect(listenerRow).toBeVisible({ timeout: 10_000 })
				await expect(listenerRow).toContainText(/dummy/i)

				await listenerPage.openDetail(listenerName)
				await expect(listenerPage.modalDetail).toBeVisible({ timeout: 10_000 })
				await expect(listenerPage.modalDetail).toContainText(listenerName)
				await expect(listenerPage.modalDetail).toContainText(/dummy/i)
				const closeDetailBtn = listenerPage.modalDetail
					.getByRole('button', { name: /^close$/i })
					.first()
				await closeDetailBtn.click()
				await expect(listenerPage.modalDetail).not.toBeVisible({ timeout: 5_000 })

				await listenerPage.openEdit(listenerName)
				await listenerPage.fillListenerName(updatedListenerName)
				await listenerPage.submitForm()
				await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await listenerPage.clearSearch()
				await listenerPage.searchListener(updatedListenerName)
				const updatedRow = await listenerPage.getRowByName(updatedListenerName)
				await expect(updatedRow).toBeVisible({ timeout: 10_000 })

				await listenerPage.deleteListener(updatedListenerName)
				await listenerPage.clearSearch()
				await listenerPage.searchListener(updatedListenerName)
				const rowAfterDelete = await listenerPage.getRowByName(updatedListenerName)
				await expect(rowAfterDelete).not.toBeVisible({ timeout: 10_000 })
			} finally {
				await apiHelper.deleteListenerByName(updatedListenerName)
				await apiHelper.deleteListenerByName(listenerName)
			}
		})

		test('clones a listener with warning banner and preserves source', async ({
			listenerPage,
			apiHelper
		}) => {
			const listenerName = `e2e-cln-lsn-${Date.now()}`
			const clonedListenerName = `${listenerName} - CLONE`

			try {
				await listenerPage.gotoListeners()
				await listenerPage.openCreateModal()
				await listenerPage.fillListenerName(listenerName)
				await listenerPage.submitForm()
				await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await listenerPage.searchListener(listenerName)
				await expect(await listenerPage.getRowByName(listenerName)).toBeVisible({
					timeout: 10_000
				})

				await listenerPage.openClone(listenerName)
				await expect(listenerPage.modalDialog).toContainText(/clone listener/i)
				await expect(listenerPage.cloneWarningBanner).toBeVisible()
				await expect(listenerPage.cloneWarningBanner).toContainText(/secret credentials/i)
				await expect(listenerPage.formNameInput).toHaveValue(clonedListenerName)

				await listenerPage.submitClone()
				await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await listenerPage.clearSearch()
				await listenerPage.searchListener(clonedListenerName)
				await expect(await listenerPage.getRowByName(clonedListenerName)).toBeVisible({
					timeout: 10_000
				})

				await listenerPage.clearSearch()
				await listenerPage.searchListener(listenerName)
				await expect(await listenerPage.getRowByName(listenerName)).toBeVisible({
					timeout: 10_000
				})
			} finally {
				await apiHelper.deleteListenerByName(clonedListenerName)
				await apiHelper.deleteListenerByName(listenerName)
			}
		})

		test('supports collapsible sidebar filters with deferred apply and reset', async ({
			listenerPage,
			page
		}) => {
			const listenerRequests: string[] = []
			const onRequest = (req: { url: () => string }) => {
				if (req.url().includes('/api/listeners')) {
					listenerRequests.push(req.url())
				}
			}

			try {
				await listenerPage.gotoListeners()

				await expect(listenerPage.filterSidebar).toBeVisible()
				await listenerPage.minimizeSidebarButton.click()
				await expect(listenerPage.filterSidebar).not.toBeVisible()
				await listenerPage.filtersToggleButton.click()
				await expect(listenerPage.filterSidebar).toBeVisible()

				listenerRequests.length = 0
				page.on('request', onRequest)

				await listenerPage.selectStatusFilter('Active')
				await listenerPage.selectTypeFilter('SYSLOG')

				await expect(listenerPage.applyFilterButton).toBeEnabled()
				expect(listenerRequests).toHaveLength(0)

				await listenerPage.applySidebarFilters()

				expect(
					listenerRequests.some((url) => {
						const parsed = new URL(url)
						return (
							parsed.searchParams.get('adm_status') === '1' &&
							parsed.searchParams.getAll('types').includes('syslog')
						)
					})
				).toBe(true)
				await expect(listenerPage.filtersToggleButton).toContainText('2')

				await listenerPage.resetSidebarFilters()
				await expect(listenerPage.applyFilterButton).toBeDisabled()
				await expect(listenerPage.filtersToggleButton).not.toContainText('2')
			} finally {
				page.off('request', onRequest)
			}
		})
	})

	test.describe('Single-Cluster Listener Form', () => {
		test.use({ storageState: STORAGE_STATE.SINGLE_CLUSTER })

		test('locks cluster selector in single-cluster session', async ({ listenerPage }) => {
			await listenerPage.gotoListeners()
			await listenerPage.openCreateModal()

			// Cluster selector must be disabled/locked for single-cluster mode
			const clusterInput = listenerPage.formClusterInput.first()
			if (await clusterInput.isVisible()) {
				await expect(clusterInput).toHaveClass(/cursor-not-allowed|opacity-50/)
			}

			await listenerPage.formCancelButton.click()
			await expect(listenerPage.modalDialog).not.toBeVisible({ timeout: 10_000 })
		})
	})
})
