// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { test, expect, STORAGE_STATE } from '../../fixtures/test-fixtures'

test.describe('Configuration Management - Hosts', () => {
	test.describe('Default Session (Multi-Cluster)', () => {
		test('renders host management page with table, search, and action header @smoke', async ({
			hostPage
		}) => {
			await hostPage.gotoHosts()

			await expect(hostPage.createHostButton).toBeVisible()
			await expect(hostPage.searchInput).toBeVisible()
			await expect(hostPage.table).toBeVisible()
		})

		test('validates required fields in create host form and handles modal cancel', async ({
			hostPage
		}) => {
			await hostPage.gotoHosts()
			await hostPage.openCreateModal()

			await expect(hostPage.modalDialog).toBeVisible()
			await expect(hostPage.formNameInput).toBeVisible()
			await expect(hostPage.formSaveButton).toBeVisible()

			// Attempt saving with empty name: form validation should keep modal open
			await hostPage.submitForm()
			await expect(hostPage.modalDialog).toBeVisible()

			// Dismiss via cancel button
			await hostPage.formCancelButton.click()
			await expect(hostPage.modalDialog).not.toBeVisible()
		})

		test('creates, views detail, and edits a host lifecycle', async ({
			hostPage,
			page,
			apiHelper
		}) => {
			const hostName = `e2e-host-${Date.now()}`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()

				await hostPage.fillHostName(hostName)
				await hostPage.setStatus(true)
				await hostPage.addLabel('environment', 'testing')

				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await hostPage.searchHost(hostName)
				const createdRow = await hostPage.getRowByName(hostName)
				await expect(createdRow).toBeVisible({ timeout: 10_000 })
				await expect(createdRow).toContainText('Active')

				await hostPage.openDetail(hostName)
				await expect(hostPage.modalDetail).toBeVisible()
				await expect(hostPage.modalDetail).toContainText(hostName)
				await expect(hostPage.modalDetail).toContainText('environment')

				await page.keyboard.press('Escape')
				await expect(hostPage.modalDetail).not.toBeVisible()

				await hostPage.deleteHost(hostName)
				await hostPage.clearSearch()
				await hostPage.searchHost(hostName)
				const rowAfterDelete = await hostPage.getRowByName(hostName)
				await expect(rowAfterDelete).not.toBeVisible({ timeout: 10_000 })
			} finally {
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('clones a host without affecting the source host', async ({
			hostPage,
			page,
			apiHelper
		}) => {
			const hostName = `e2e-clone-host-${Date.now()}`
			const defaultClonedName = `${hostName} - CLONE`
			const editedClonedName = `${hostName}-cloned-ed`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)
				await hostPage.setStatus(true)
				await hostPage.addLabel('env', 'source')
				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await hostPage.searchHost(hostName)
				await expect(await hostPage.getRowByName(hostName)).toBeVisible({ timeout: 10_000 })

				await hostPage.openClone(hostName)
				await expect(hostPage.modalDialog).toContainText(/clone host/i)
				await expect(hostPage.cloneWarningBanner).not.toBeVisible()
				await expect(hostPage.formNameInput).toHaveValue(defaultClonedName)

				await hostPage.fillHostName(editedClonedName)
				await hostPage.submitClone()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await hostPage.clearSearch()
				await hostPage.searchHost(editedClonedName)
				await expect(await hostPage.getRowByName(editedClonedName)).toBeVisible({
					timeout: 10_000
				})

				// Verify source host remains untouched
				await hostPage.clearSearch()
				await hostPage.searchHost(hostName)
				await expect(await hostPage.getRowByName(hostName)).toBeVisible({ timeout: 10_000 })
				await hostPage.openDetail(hostName)
				await expect(hostPage.modalDetail).toContainText(hostName)
				await expect(hostPage.modalDetail).toContainText('source')
				await page.keyboard.press('Escape')
				await expect(hostPage.modalDetail).not.toBeVisible()
			} finally {
				await apiHelper.deleteHostByName(editedClonedName)
				await apiHelper.deleteHostByName(defaultClonedName)
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('handles template unapply choice modal during host update', async ({
			hostPage,
			apiHelper
		}) => {
			const hostName = `e2e-tpl-${Date.now()}`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)

				const templateCount = await hostPage.getAvailableTemplateCount()
				if (templateCount > 0) {
					const linkedTemplateName = await hostPage.selectFirstTemplate()
					await hostPage.submitForm()
					await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

					await hostPage.searchHost(hostName)
					const hostRow = await hostPage.getRowByName(hostName)
					await expect(hostRow).toBeVisible({ timeout: 10_000 })
					await expect(hostRow).toContainText(linkedTemplateName)

					await hostPage.openEdit(hostName)
					await hostPage.deselectFirstTemplate()
					await hostPage.submitForm()

					await expect(hostPage.modalUnapplyTemplate).toBeVisible({ timeout: 10_000 })
					await hostPage.confirmUnapplyTemplate(false)

					await hostPage.deleteHost(hostName)
				} else {
					await hostPage.formCancelButton.click()
				}
			} finally {
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('deletes host with confirmation modal lifecycle', async ({ hostPage, apiHelper }) => {
			const hostName = `e2e-del-${Date.now()}`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)
				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await hostPage.searchHost(hostName)
				const targetRow = await hostPage.getRowByName(hostName)
				await expect(targetRow).toBeVisible({ timeout: 10_000 })

				await hostPage.deleteHost(hostName)

				await hostPage.clearSearch()
				await hostPage.searchHost(hostName)
				const deletedRow = await hostPage.getRowByName(hostName)
				await expect(deletedRow).not.toBeVisible({ timeout: 10_000 })
			} finally {
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('filters hosts via desktop filter sidebar with deferred apply, minimize/expand, and reset', async ({
			hostPage,
			page,
			apiHelper
		}) => {
			const hostName = `e2e-filter-host-${Date.now()}`
			const labelKey = 'e2e_filter_key'
			const labelValue = `val-${Date.now()}`
			const hostRequests: string[] = []
			const onRequest = (req: { url: () => string }) => {
				if (req.url().includes('/api/hosts')) {
					hostRequests.push(req.url())
				}
			}

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)
				await hostPage.setStatus(true)
				await hostPage.addLabel(labelKey, labelValue)
				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await expect(hostPage.filterSidebar).toBeVisible()
				await hostPage.minimizeSidebarButton.click()
				await expect(hostPage.filterSidebar).not.toBeVisible()
				await hostPage.filtersToggleButton.click()
				await expect(hostPage.filterSidebar).toBeVisible()

				hostRequests.length = 0
				page.on('request', onRequest)

				await hostPage.selectStatusFilter('Active')
				await hostPage.applyLabelsFilter(labelKey, labelValue)

				await expect(hostPage.applyFilterButton).toBeEnabled()
				expect(hostRequests).toHaveLength(0)

				await hostPage.applySidebarFilters()

				expect(
					hostRequests.some((url) => {
						const parsed = new URL(url)
						return (
							parsed.searchParams.get('adm_status') === '1' &&
							Boolean(parsed.searchParams.get('labels')?.includes(labelKey))
						)
					})
				).toBe(true)
				await expect(hostPage.filtersToggleButton).toContainText('2')
				await expect(await hostPage.getRowByName(hostName)).toBeVisible({ timeout: 10_000 })

				await hostPage.resetSidebarFilters()
				await expect(hostPage.applyFilterButton).toBeDisabled()
				await expect(hostPage.filtersToggleButton).not.toContainText('2')
			} finally {
				page.off('request', onRequest)
				await apiHelper.deleteHostByName(hostName)
			}
		})
	})

	test.describe('Single-Cluster Host Form', () => {
		test.use({ storageState: STORAGE_STATE.SINGLE_CLUSTER })

		test('locks cluster selector in single-cluster session', async ({ hostPage }) => {
			await hostPage.gotoHosts()
			await hostPage.openCreateModal()

			// Cluster selector must be disabled/locked for single-cluster mode
			const clusterInput = hostPage.formClusterInput.first()
			if (await clusterInput.isVisible()) {
				await expect(clusterInput).toHaveClass(/cursor-not-allowed|opacity-50/)
			}

			await hostPage.formCancelButton.click()
			await expect(hostPage.modalDialog).not.toBeVisible()
		})
	})
})
