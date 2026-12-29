// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { httpService } from '@/app/services/http.service'
import { useLookupTableStore } from '@/stores/lookup-tables.store'
import { FormMode } from '@@/shared/types/app.type'
import {
	getLookupTableFormSchema,
	type ILookupTable,
	type ILookupTableForm
} from '@@/shared/types/lookup-table.type'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/app/services/http.service', () => ({
	httpService: {
		get: vi.fn(),
		post: vi.fn(),
		put: vi.fn(),
		delete: vi.fn()
	}
}))

const cluster1 = '/patrolli-cluster-01'
const cluster2 = '/patrolli-cluster-02'

const form: ILookupTableForm = {
	name: 'Routers',
	adm_status: 1,
	source: { type: 'processor', columns: [{ name: 'ip', value_type: 'ip' }] },
	key: { type: 'hash', key_columns: ['ip'] }
}

const table = (id: string, cluster_url = cluster1): ILookupTable => ({
	...form,
	key: { type: 'hash', key_columns: ['ip'] },
	lookup_table_id: id,
	last_updated: '2026-12-28T00:00:00Z',
	cluster_url
})

const listResponse = (lookup_tables: ILookupTable[], total = lookup_tables.length) => ({
	status_code: 200,
	success: true,
	data: { lookup_tables, total }
})

// The shape axios.service rejects with
const apiError = (status: number, detail: string) => ({
	message: `Request failed with status code ${status}`,
	status,
	data: { success: false, error: { title: 'Error', detail } }
})

describe('Lookup Tables Store', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.resetAllMocks()
	})

	describe('list', () => {
		it('loads lookup tables of the selected cluster', async () => {
			const store = useLookupTableStore()
			vi.mocked(httpService.get).mockResolvedValueOnce(listResponse([table('lt-1')], 12))
			store.filter.name = 'rout'

			await store.fetchLookupTables([cluster1])

			expect(httpService.get).toHaveBeenCalledWith(
				'/api/lookup-tables',
				{ params: { name: 'rout', limit: 10, offset: 0 } },
				[cluster1]
			)
			expect(store.lookupTables.map((t) => t.lookup_table_id)).toEqual(['lt-1'])
			expect(store.pagination.totalRecords).toBe(12)
			expect(store.loading.table).toBe(false)
		})

		it('sends the name without surrounding spaces', async () => {
			const store = useLookupTableStore()
			vi.mocked(httpService.get).mockResolvedValue(listResponse([]))
			const sentNames = () =>
				vi.mocked(httpService.get).mock.calls.map((call) => call[1]?.params.name)

			store.filter.name = 'routers '
			await store.fetchLookupTables()
			await store.fetchAllMatchingLookupTables()
			store.filter.name = '  '
			await store.fetchLookupTables()

			expect(sentNames()).toEqual(['routers', 'routers', undefined])
			expect(store.filter.name).toBe('  ')
		})

		it('ignores a slow response that a newer request has replaced', async () => {
			const store = useLookupTableStore()
			let resolveSlow!: (value: unknown) => void
			vi.mocked(httpService.get)
				.mockImplementationOnce(() => new Promise((resolve) => (resolveSlow = resolve)))
				.mockResolvedValueOnce(listResponse([table('new')]))

			const slow = store.fetchLookupTables()
			await store.fetchLookupTables()
			resolveSlow(listResponse([table('stale')]))
			await slow

			expect(store.lookupTables.map((t) => t.lookup_table_id)).toEqual(['new'])
			expect(store.loading.table).toBe(false)
		})

		it('resets filter and pagination', () => {
			const store = useLookupTableStore()
			store.filter.name = 'rout'
			store.filter.limit = 50
			store.filter.offset = 100
			store.pagination.rows = 50
			store.pagination.currentPage = 3

			store.resetFilter()

			expect(store.filter).toEqual({ name: undefined, limit: 10, offset: 0 })
			expect(store.pagination).toMatchObject({ rows: 10, currentPage: 1 })
		})

		it('collects every page when fetching all matching lookup tables', async () => {
			const store = useLookupTableStore()
			vi.mocked(httpService.get)
				.mockResolvedValueOnce(listResponse([table('lt-1'), table('lt-2')], 3))
				.mockResolvedValueOnce(listResponse([table('lt-3')], 3))

			const all = await store.fetchAllMatchingLookupTables([cluster1], 2)

			expect(all.map((t) => t.lookup_table_id)).toEqual(['lt-1', 'lt-2', 'lt-3'])
			expect(vi.mocked(httpService.get).mock.calls[1]![1]).toMatchObject({
				params: { limit: 2, offset: 2 }
			})
		})
	})

	describe('create, update and delete', () => {
		it('writes to the target cluster, then refreshes the clusters on screen', async () => {
			const store = useLookupTableStore()
			vi.mocked(httpService.get).mockResolvedValue(listResponse([table('lt-1')]))
			vi.mocked(httpService.post).mockResolvedValueOnce({ success: true })
			vi.mocked(httpService.put).mockResolvedValueOnce({ success: true })
			await store.fetchLookupTables([cluster1])
			vi.mocked(httpService.get).mockClear()

			await store.createLookupTable(form, [cluster2])
			await store.updateLookupTable('lt-1', form, [cluster2])

			expect(httpService.post).toHaveBeenCalledWith('/api/lookup-tables', form, undefined, [
				cluster2
			])
			expect(httpService.put).toHaveBeenCalledWith(
				'/api/lookup-tables/lt-1',
				form,
				undefined,
				[cluster2]
			)
			expect(vi.mocked(httpService.get).mock.calls.map((call) => call[2])).toEqual([
				[cluster1],
				[cluster1]
			])
			expect(store.loading.form).toBe(false)
		})

		it('keeps the core error message and rethrows when saving fails', async () => {
			const store = useLookupTableStore()
			const failure = apiError(409, 'A BGP listener can only feed one lookup table')
			vi.mocked(httpService.post).mockRejectedValueOnce(failure)

			await expect(store.createLookupTable(form)).rejects.toBe(failure)

			expect(store.error).toBe('A BGP listener can only feed one lookup table')
			expect(store.loading.form).toBe(false)
			expect(httpService.get).not.toHaveBeenCalled()
		})

		it('treats the empty 204 as deleted and drops the row from its own cluster', async () => {
			const store = useLookupTableStore()
			vi.mocked(httpService.delete).mockResolvedValueOnce('')
			store.lookupTables = [table('lt-1', cluster1), table('lt-1', cluster2)]

			await store.deleteLookupTable('lt-1', [cluster1])

			// Without rethrowErrors a failed delete would look like a success
			expect(httpService.delete).toHaveBeenCalledWith(
				'/api/lookup-tables/lt-1',
				{ rethrowErrors: true },
				[cluster1]
			)
			expect(store.lookupTables.map((t) => t.cluster_url)).toEqual([cluster2])
			// The table component refetches, because it also clamps the page
			expect(httpService.get).not.toHaveBeenCalled()
		})

		it('keeps the row and rethrows when deleting fails', async () => {
			const store = useLookupTableStore()
			const failure = apiError(403, 'Permission denied')
			vi.mocked(httpService.delete).mockRejectedValueOnce(failure)
			store.lookupTables = [table('lt-1')]

			await expect(store.deleteLookupTable('lt-1')).rejects.toBe(failure)

			expect(store.error).toBe('Permission denied')
			expect(store.lookupTables).toHaveLength(1)
			expect(store.loading.form).toBe(false)
		})
	})

	describe('bulk actions', () => {
		it('updates only the rows that succeeded', async () => {
			const store = useLookupTableStore()
			const rows = [table('lt-1'), table('lt-2')]
			store.lookupTables = rows
			vi.mocked(httpService.post).mockResolvedValueOnce({
				success: true,
				data: {
					succeeded: [{ lookup_table_id: 'lt-1', cluster_url: cluster1 }],
					failed: [{ lookup_table_id: 'lt-2', cluster_url: cluster1, error: 'Nope' }]
				}
			})

			const result = await store.bulkUpdateLookupTableStatus(rows, 0)

			const [path, payload] = vi.mocked(httpService.post).mock.calls[0]!
			expect(path).toBe('/api/lookup-tables/bulk-status')
			expect(payload.items[0]).toEqual({
				lookup_table_id: 'lt-1',
				name: 'Routers',
				source: form.source,
				key: form.key,
				labels: undefined,
				adm_status: 0,
				cluster_url: cluster1
			})
			expect(result.failed.map((f) => f.error)).toEqual(['Nope'])
			expect(store.lookupTables.map((t) => t.adm_status)).toEqual([0, 1])
		})

		it('removes a deleted row only from its own cluster', async () => {
			const store = useLookupTableStore()
			const target = table('lt-1', cluster1)
			store.lookupTables = [target, table('lt-1', cluster2)]
			vi.mocked(httpService.post).mockResolvedValueOnce({
				success: true,
				data: {
					succeeded: [{ lookup_table_id: 'lt-1', cluster_url: cluster1 }],
					failed: []
				}
			})

			await store.bulkDeleteLookupTables([target])

			expect(vi.mocked(httpService.post).mock.calls[0]!.slice(0, 2)).toEqual([
				'/api/lookup-tables/bulk-delete',
				{ items: [{ lookup_table_id: 'lt-1', cluster_url: cluster1 }] }
			])
			expect(store.lookupTables.map((t) => t.cluster_url)).toEqual([cluster2])
		})
	})

	it('opens and closes the form modal', () => {
		const store = useLookupTableStore()

		store.toggleLookupTableModalForm(true, FormMode.UPDATE, table('lt-1'))
		expect(store.lookupTableModalShow).toBe(true)
		expect(store.lookupTableFormMode).toBe(FormMode.UPDATE)
		expect(store.currentLookupTable?.lookup_table_id).toBe('lt-1')

		store.toggleLookupTableModalForm(false)
		expect(store.lookupTableModalShow).toBe(false)
		expect(store.currentLookupTable).toBeNull()
	})
})

describe('getLookupTableFormSchema', () => {
	const issuesOf = (value: any) => {
		const result = getLookupTableFormSchema(value.source.type).safeParse(value)
		return result.error?.issues.map((issue) => issue.path.join('.')) ?? []
	}
	const csv = (format: Record<string, unknown>) => ({
		type: 'file',
		paths: ['/data/a.csv'],
		format: { type: 'csv', has_headers: true, ...format }
	})
	const processor = (...columns: [string, string][]) => ({
		type: 'processor',
		columns: columns.map(([name, value_type]) => ({ name, value_type }))
	})
	const hash = (...key_columns: string[]) => ({ type: 'hash', key_columns })
	const prefix = (prefix_column: string, ...partition_columns: string[]) => ({
		type: 'prefix',
		prefix_column,
		partition_columns
	})

	it('accepts valid processor, file and BGP tables', () => {
		expect(issuesOf(form)).toEqual([])
		expect(issuesOf({ ...form, source: csv({}), key: hash('any') })).toEqual([])
		expect(
			issuesOf({
				name: 'Routes',
				adm_status: 1,
				source: { type: 'bgp', listener: '0199a0e1-dead-7eef-8afe-000000000000' }
			})
		).toEqual([])
	})

	it.each([
		['blank name', { name: '  ' }, 'name'],
		['missing key', { key: undefined }, 'key'],
		['no columns', { source: processor(), key: hash('ip') }, 'source.columns'],
		[
			'duplicate columns',
			{ source: processor(['ip', 'ip'], ['ip', 'string']) },
			'source.columns'
		],
		['no key columns', { key: hash() }, 'key.key_columns'],
		['unknown key column', { key: hash('nope') }, 'key.key_columns'],
		[
			'double key column',
			{ source: processor(['load', 'double']), key: hash('load') },
			'key.key_columns'
		],
		['non-string prefix column', { key: prefix('ip') }, 'key.prefix_column'],
		[
			'prefix column as partition',
			{ source: processor(['net', 'string'], ['x', 'ip']), key: prefix('net', 'net') },
			'key.partition_columns'
		],
		[
			'prefix as the only column',
			{ source: processor(['net', 'string']), key: prefix('net') },
			'key.prefix_column'
		],
		['no paths', { source: { ...csv({}), paths: [] } }, 'source.paths'],
		[
			'no header row or names',
			{ source: csv({ has_headers: false }) },
			'source.format.headers'
		],
		['key outside CSV headers', { source: csv({ headers: ['site'] }) }, 'key.key_columns']
	])('rejects %s', (_name, overrides, path) => {
		expect(issuesOf({ ...form, ...overrides })).toContain(path)
	})
})
