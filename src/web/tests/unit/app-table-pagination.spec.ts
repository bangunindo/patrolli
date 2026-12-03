// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import AppTable from '@/components/app/AppTable.vue'

describe('AppTable Pagination State Management', () => {
	const columns = [
		{ key: 'id', title: 'ID' },
		{ key: 'name', title: 'Name' }
	]

	const sampleData = Array.from({ length: 25 }, (_, i) => ({
		id: i + 1,
		name: `Item ${i + 1}`
	}))

	const defaultStubs: Record<string, any> = {
		UiIcon: true,
		UiPagination: true,
		UiPaginationList: true,
		UiPaginationFirst: true,
		UiPaginationPrev: true,
		UiPaginationNext: true,
		UiPaginationLast: true,
		UiPaginationListItem: true,
		UiPaginationEllipsis: true,
		UiButton: true,
		UiCheckbox: true,
		UiSelect: true,
		UiSelectTrigger: true,
		UiSelectValue: true,
		UiSelectContent: true,
		UiSelectItem: true
	}

	const mountAppTable = (props: Record<string, any>, customStubs: Record<string, any> = {}) =>
		mount(AppTable, {
			props: {
				columns,
				...props
			},
			global: {
				stubs: {
					...defaultStubs,
					...customStubs
				}
			}
		})

	it('computes currentPage and pagination info correctly', () => {
		const wrapper = mountAppTable({
			data: sampleData.slice(10, 20),
			pagination: {
				rows: 10,
				currentPage: 2,
				totalRecords: 25
			}
		})

		const text = wrapper.find('.pagination-info').text()
		expect(text).toContain('11-20')
		expect(text).toContain('25')
	})

	it('derives currentPage from offset and rows if currentPage is undefined', () => {
		const wrapper = mountAppTable({
			data: sampleData.slice(20, 25),
			pagination: {
				limit: 10,
				offset: 20,
				total: 35
			}
		})

		const text = wrapper.find('.pagination-info').text()
		expect(text).toContain('21-30')
		expect(text).toContain('35')
	})

	it('updates internal currentPage and emits update:page', async () => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 25
		})

		const wrapper = mountAppTable(
			{
				data: sampleData.slice(0, 10),
				pagination
			},
			{
				UiPagination: {
					props: ['page', 'total', 'itemsPerPage'],
					template: `
						<div class="ui-pagination-stub">
							<button class="goto-page-2" @click="$emit('update:page', 2)">Page 2</button>
						</div>
					`
				}
			}
		)

		await wrapper.find('.goto-page-2').trigger('click')
		await flushPromises()

		expect(wrapper.emitted('update:page')).toBeTruthy()
		expect(wrapper.emitted('update:page')![0][0]).toEqual({
			limit: 10,
			offset: 10,
			page: 2
		})

		expect(wrapper.find('.pagination-info').text()).toContain('11-20')
	})

	it('auto-clamps currentPage when totalRecords drops below current page offset', async () => {
		const pagination = reactive({
			rows: 10,
			currentPage: 3,
			totalRecords: 30
		})

		const wrapper = mountAppTable({
			data: sampleData.slice(20, 25),
			pagination
		})

		// Simulate deletion: totalRecords decreases from 30 to 15 (maxPage becomes 2)
		pagination.totalRecords = 15
		await nextTick()
		await flushPromises()

		expect(wrapper.emitted('update:page')).toBeTruthy()
		const lastEmission = wrapper.emitted('update:page')!.slice(-1)[0][0]
		expect(lastEmission).toEqual({
			limit: 10,
			offset: 10,
			page: 2
		})
		expect(wrapper.find('.pagination-info').text()).toContain('11-15')
	})

	it('emits update:page with page 1 and new limit when changing rows per page', async () => {
		const pagination = reactive({
			rows: 10,
			currentPage: 2,
			totalRecords: 50
		})

		const wrapper = mountAppTable(
			{
				data: sampleData.slice(10, 20),
				pagination
			},
			{
				UiSelect: {
					props: ['modelValue'],
					template: `
						<div class="ui-select-stub" :data-value="modelValue">
							<button class="select-25" @click="$emit('update:modelValue', '25')">25</button>
							<slot />
						</div>
					`
				},
				UiSelectTrigger: { template: '<div><slot /></div>' },
				UiSelectContent: { template: '<div><slot /></div>' },
				UiSelectItem: {
					props: ['value'],
					template: '<span :data-size="value"><slot /></span>'
				}
			}
		)

		const sizes = wrapper.findAll('[data-size]').map((el) => el.attributes('data-size'))
		expect(sizes).toEqual(['10', '25', '50', '100'])

		await wrapper.find('.select-25').trigger('click')
		await flushPromises()

		expect(wrapper.emitted('update:page')?.[0][0]).toEqual({
			limit: 25,
			offset: 0,
			page: 1
		})

		await wrapper.setProps({ hidePageSizeSelector: true })
		expect(wrapper.find('.pagination-size-selector').exists()).toBe(false)
	})

	it('applies desktop internal scroll container, sticky thead, and fixed pagination footer classes', () => {
		const wrapper = mountAppTable({
			data: sampleData.slice(0, 10),
			pagination: {
				rows: 10,
				currentPage: 1,
				totalRecords: 25
			}
		})

		expect(wrapper.find('.patrolli-table').classes()).toEqual(
			expect.arrayContaining(['flex', 'flex-col', 'min-h-0'])
		)
		expect(wrapper.find('.patrolli-table-container').classes()).toEqual(
			expect.arrayContaining([
				'flex',
				'flex-col',
				'min-h-0',
				'max-h-[65dvh]',
				'viewport-lock-table'
			])
		)
		expect(wrapper.find('thead').classes()).toEqual(
			expect.arrayContaining(['sticky', 'top-0', 'z-10'])
		)
		expect(wrapper.find('.patrolli-pagination-footer').classes()).toContain('shrink-0')
	})

	it('does not reset hydrated page to 1 while loading is true and totalRecords is 0', async () => {
		const pagination = reactive({
			rows: 10,
			currentPage: 1,
			totalRecords: 0
		})

		const wrapper = mountAppTable({
			data: [],
			loading: false,
			pagination
		})

		// Simulate reload hydrating ?page=2&limit=25 while fetch starts (loading=true, totalRecords=0)
		pagination.currentPage = 2
		pagination.rows = 25
		await wrapper.setProps({ loading: true })
		await flushPromises()

		expect(wrapper.emitted('update:page')).toBeUndefined()

		// Simulate fetch completing with 40 records (page 2 of 25 is valid)
		pagination.totalRecords = 40
		await wrapper.setProps({ loading: false })
		await flushPromises()

		expect(wrapper.emitted('update:page')).toBeUndefined()
	})

	it('does not clamp hydrated page to 1 when fetch fails with hasError=true', async () => {
		const pagination = reactive({
			rows: 10,
			currentPage: 3,
			totalRecords: 0
		})

		const wrapper = mountAppTable({
			data: [],
			loading: true,
			hasError: false,
			pagination
		})

		await wrapper.setProps({ loading: false, hasError: true })
		await flushPromises()

		expect(wrapper.emitted('update:page')).toBeUndefined()
	})
})
