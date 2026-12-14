// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { test, expect, STORAGE_STATE } from '../../fixtures/test-fixtures'

test.describe('Configuration Management - Endpoints', () => {
	test.describe('Authenticated Session (Multi-Cluster)', () => {
		test('renders endpoints page with table, search, and action header @smoke', async ({
			endpointPage
		}) => {
			await endpointPage.gotoEndpoints()

			await expect(endpointPage.createEndpointButton).toBeVisible()
			await expect(endpointPage.searchInput).toBeVisible()
			await expect(endpointPage.table).toBeVisible()
		})

		test('validates required fields in create endpoint form and handles modal cancel', async ({
			endpointPage
		}) => {
			await endpointPage.gotoEndpoints()
			await endpointPage.openCreateModal()

			await expect(endpointPage.modalDialog).toBeVisible()
			await expect(endpointPage.formSaveButton).toBeVisible()

			// Attempt saving without required name & host: validation keeps dialog open
			await endpointPage.submitForm()
			await expect(endpointPage.modalDialog).toBeVisible()

			// Dismiss dialog via cancel button
			await endpointPage.formCancelButton.click()
			await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 10_000 })
		})

		test('validates HTTP protocol requirements in endpoint form', async ({ endpointPage }) => {
			await endpointPage.gotoEndpoints()
			await endpointPage.openCreateModal()
			await expect(endpointPage.modalDialog).toBeVisible()

			// Select HTTP protocol
			await endpointPage.selectProtocol('http')

			// HTTP URL input should be displayed
			await expect(endpointPage.formUrlInput).toBeVisible({ timeout: 5_000 })

			// Fill invalid url and submit
			await endpointPage.fillEndpointName(`e2e-http-${Date.now()}`)
			await endpointPage.fillHttpUrl('invalid-url-no-scheme')
			await endpointPage.submitForm()

			// Validation retains the dialog
			await expect(endpointPage.modalDialog).toBeVisible()

			// Cancel form dialog
			await endpointPage.formCancelButton.click()
			await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 10_000 })
		})

		test('creates, views detail, and edits an endpoint lifecycle with dynamic host', async ({
			hostPage,
			endpointPage,
			apiHelper
		}) => {
			const hostName = `e2e-h-ep-${Date.now()}`
			const endpointName = `e2e-ep-${Date.now()}`
			const updatedEndpointName = `${endpointName}-mod`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)
				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.gotoEndpoints()
				await endpointPage.openCreateModal()
				await endpointPage.fillEndpointName(endpointName)
				await endpointPage.selectHost(hostName)
				await endpointPage.fillSnmpV1OrV2c('192.168.1.100:161', 'public')
				await endpointPage.submitForm()
				await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.searchEndpoint(endpointName)
				const endpointRow = await endpointPage.getRowByName(endpointName)
				await expect(endpointRow).toBeVisible({ timeout: 10_000 })
				await expect(endpointRow).toContainText(hostName)

				await endpointPage.openDetail(endpointName)
				await expect(endpointPage.modalDetail).toBeVisible({ timeout: 10_000 })
				await expect(endpointPage.modalDetail).toContainText(endpointName)
				await expect(endpointPage.modalDetail).toContainText(hostName)
				const closeDetailBtn = endpointPage.modalDetail
					.getByRole('button', { name: /^close$/i })
					.first()
				await closeDetailBtn.click()
				await expect(endpointPage.modalDetail).not.toBeVisible({ timeout: 5_000 })

				await endpointPage.openEdit(endpointName)
				await endpointPage.fillEndpointName(updatedEndpointName)
				await endpointPage.submitForm()
				await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.clearSearch()
				await endpointPage.searchEndpoint(updatedEndpointName)
				const updatedRow = await endpointPage.getRowByName(updatedEndpointName)
				await expect(updatedRow).toBeVisible({ timeout: 10_000 })

				await endpointPage.deleteEndpoint(updatedEndpointName)
				await endpointPage.clearSearch()
				await endpointPage.searchEndpoint(updatedEndpointName)
				const rowAfterDelete = await endpointPage.getRowByName(updatedEndpointName)
				await expect(rowAfterDelete).not.toBeVisible({ timeout: 10_000 })
			} finally {
				await apiHelper.deleteEndpointByName(updatedEndpointName)
				await apiHelper.deleteEndpointByName(endpointName)
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('clones an endpoint, clears secret credentials, and requires re-entry', async ({
			hostPage,
			endpointPage,
			apiHelper
		}) => {
			const hostName = `e2e-h-cln-ep-${Date.now()}`
			const endpointName = `e2e-cln-ep-${Date.now()}`
			const clonedEndpointName = `${endpointName} - CLONE`

			try {
				await hostPage.gotoHosts()
				await hostPage.openCreateModal()
				await hostPage.fillHostName(hostName)
				await hostPage.submitForm()
				await expect(hostPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.gotoEndpoints()
				await endpointPage.openCreateModal()
				await endpointPage.fillEndpointName(endpointName)
				await endpointPage.selectHost(hostName)
				await endpointPage.fillSnmpV1OrV2c('192.168.1.105:161', 'source-secret')
				await endpointPage.submitForm()
				await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.searchEndpoint(endpointName)
				await expect(await endpointPage.getRowByName(endpointName)).toBeVisible({
					timeout: 10_000
				})

				await endpointPage.openClone(endpointName)
				await expect(endpointPage.modalDialog).toContainText(/clone endpoint/i)
				await expect(endpointPage.cloneWarningBanner).toBeVisible()
				await expect(endpointPage.cloneWarningBanner).toContainText(/secret credentials/i)
				await expect(endpointPage.formNameInput).toHaveValue(clonedEndpointName)
				await expect(endpointPage.modalDialog).not.toContainText(/configured on server/i)
				await expect(endpointPage.formCommunityInput).toHaveValue('')

				// Submitting without re-entering required secret should keep modal open
				await endpointPage.submitClone()
				await expect(endpointPage.modalDialog).toBeVisible()

				// Re-enter secret and save clone
				await endpointPage.formCommunityInput.fill('cloned-secret')
				await endpointPage.submitClone()
				await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 15_000 })

				await endpointPage.clearSearch()
				await endpointPage.searchEndpoint(clonedEndpointName)
				await expect(await endpointPage.getRowByName(clonedEndpointName)).toBeVisible({
					timeout: 10_000
				})

				// Verify source endpoint remains intact
				await endpointPage.clearSearch()
				await endpointPage.searchEndpoint(endpointName)
				await expect(await endpointPage.getRowByName(endpointName)).toBeVisible({
					timeout: 10_000
				})
			} finally {
				await apiHelper.deleteEndpointByName(clonedEndpointName)
				await apiHelper.deleteEndpointByName(endpointName)
				await apiHelper.deleteHostByName(hostName)
			}
		})

		test('supports collapsible sidebar filters with deferred apply and reset', async ({
			endpointPage,
			page
		}) => {
			const endpointRequests: string[] = []
			const onRequest = (req: { url: () => string }) => {
				if (req.url().includes('/api/endpoints')) {
					endpointRequests.push(req.url())
				}
			}

			try {
				await endpointPage.gotoEndpoints()

				await expect(endpointPage.filterSidebar).toBeVisible()
				await endpointPage.minimizeSidebarButton.click()
				await expect(endpointPage.filterSidebar).not.toBeVisible()
				await endpointPage.filtersToggleButton.click()
				await expect(endpointPage.filterSidebar).toBeVisible()

				endpointRequests.length = 0
				page.on('request', onRequest)

				await endpointPage.selectStatusFilter('Active')
				await endpointPage.selectTypeFilter('SNMP_V2C')

				await expect(endpointPage.applyFilterButton).toBeEnabled()
				expect(endpointRequests).toHaveLength(0)

				await endpointPage.applySidebarFilters()

				expect(
					endpointRequests.some((url) => {
						const parsed = new URL(url)
						return (
							parsed.searchParams.get('adm_status') === '1' &&
							parsed.searchParams.getAll('types').includes('snmp_v2c')
						)
					})
				).toBe(true)
				await expect(endpointPage.filtersToggleButton).toContainText('2')

				await endpointPage.resetSidebarFilters()
				await expect(endpointPage.applyFilterButton).toBeDisabled()
				await expect(endpointPage.filtersToggleButton).not.toContainText('2')
			} finally {
				page.off('request', onRequest)
			}
		})
	})

	test.describe('Single-Cluster Endpoint Form', () => {
		test.use({ storageState: STORAGE_STATE.SINGLE_CLUSTER })

		test('locks cluster selector in single-cluster session', async ({ endpointPage }) => {
			await endpointPage.gotoEndpoints()
			await endpointPage.openCreateModal()

			// Cluster selector must be disabled/locked for single-cluster mode
			const clusterInput = endpointPage.formClusterInput.first()
			if (await clusterInput.isVisible()) {
				await expect(clusterInput).toHaveClass(/cursor-not-allowed|opacity-50/)
			}

			await endpointPage.formCancelButton.click()
			await expect(endpointPage.modalDialog).not.toBeVisible({ timeout: 10_000 })
		})
	})
})
