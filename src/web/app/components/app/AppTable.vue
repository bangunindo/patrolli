<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, unref, watch } from 'vue'
import { ScrollAreaCorner, ScrollAreaRoot, ScrollAreaViewport } from 'reka-ui'
import AppLoading from '@/components/app/loading/AppLoading.vue'
import { ScrollBar } from '@/components/ui/scroll-area'

type TAlign = 'left' | 'center' | 'right'
type TLoadingPosition = 'top' | 'bottom'
type TSortOrder = 'asc' | 'desc' | null

interface ITableColumn {
	key: string
	title?: string
	sortable?: boolean
	width?: number | string
	align?: TAlign
}

const selected = defineModel<any[]>('selected', { default: () => [] })

const emits = defineEmits(['update:page', 'update:sort', 'row-click'])

const props = withDefaults(
	defineProps<{
		columns: ITableColumn[]
		data?: any[]
		datas?: any[]
		loading?: boolean
		hasError?: boolean
		pagination?: any
		noPagination?: boolean
		loadingPosition?: TLoadingPosition
		useAction?: boolean
		useSelection?: boolean
		selectionKey?: string | ((row: any) => string)
		entityLabel?: string
		hidePaginationInfo?: boolean
		pageSizeOptions?: number[]
		hidePageSizeSelector?: boolean
		sortKey?: string | null
		sortOrder?: TSortOrder
		rowClickable?: boolean
	}>(),
	{
		columns: () => [
			{
				key: 'index',
				title: '#'
			}
		],
		loading: false,
		hasError: false,
		noPagination: false,
		loadingPosition: 'bottom',
		useAction: true,
		useSelection: false,
		selectionKey: 'id',
		entityLabel: 'items',
		hidePaginationInfo: false,
		pageSizeOptions: () => [10, 25, 50, 100],
		hidePageSizeSelector: false,
		sortKey: undefined,
		sortOrder: undefined,
		rowClickable: false
	}
)

const tableData = computed(() => {
	const raw = unref(props.data) ?? unref(props.datas) ?? []
	return Array.isArray(raw) ? raw : []
})

const currentSortKey = ref<string | null>(props.sortKey ?? null)
const currentSortOrder = ref<TSortOrder>(props.sortOrder ?? null)

watch(
	() => [props.sortKey, props.sortOrder] as const,
	([nextKey, nextOrder]) => {
		if (nextKey !== undefined) {
			currentSortKey.value = nextKey ?? null
		}
		if (nextOrder !== undefined) {
			currentSortOrder.value = nextOrder ?? null
		}
	}
)

const handleSort = (column: ITableColumn) => {
	if (!column.sortable) return

	if (currentSortKey.value === column.key) {
		// Toggle sort order: asc -> desc -> null
		if (currentSortOrder.value === 'asc') {
			currentSortOrder.value = 'desc'
		} else if (currentSortOrder.value === 'desc') {
			currentSortOrder.value = null
			currentSortKey.value = null
		} else {
			currentSortOrder.value = 'asc'
		}
	} else {
		currentSortKey.value = column.key
		currentSortOrder.value = 'asc'
	}

	emits('update:sort', {
		key: currentSortKey.value,
		order: currentSortOrder.value
	})
}

const alignClassMap = (column: ITableColumn) => ({
	'text-left': column.align === 'left' || column.align === undefined,
	'text-center': column.align === 'center',
	'text-right': column.align === 'right'
})

const internalCurrentPage = ref<number | null>(null)

watch(
	() => [props.pagination?.currentPage, props.pagination?.offset],
	() => {
		internalCurrentPage.value = null
	}
)

const updatePage = (page: number, pageProps: any) => {
	const rows = pageProps?.rows ?? pageProps?.limit ?? 10
	internalCurrentPage.value = page
	const payload = {
		limit: rows,
		offset: (page - 1) * rows,
		page: page
	}

	emits('update:page', payload)
}

const colspanlength = computed(() => {
	let total = props.columns.length
	if (props.useAction) total += 1
	if (props.useSelection) total += 1
	return total
})

const getRowSelectionKey = (row: any): string | number | undefined => {
	if (typeof props.selectionKey === 'function') {
		return props.selectionKey(row)
	}
	if (typeof props.selectionKey === 'string' && props.selectionKey) {
		return row?.[props.selectionKey]
	}
	return undefined
}

const selectedRowKeys = computed(() => {
	const keys = new Set<string | number>()
	const strings = new Set<string>()
	const currentSelected = Array.isArray(selected.value) ? selected.value : []
	for (const item of currentSelected) {
		const key = getRowSelectionKey(item)
		if (key !== undefined) {
			keys.add(key)
		} else {
			strings.add(JSON.stringify(item))
		}
	}
	return { keys, strings }
})

const isRowSelected = (row: any) => {
	if (!props.useSelection) return false
	const rowKey = getRowSelectionKey(row)
	if (rowKey === undefined) {
		return selectedRowKeys.value.strings.has(JSON.stringify(row))
	}
	return selectedRowKeys.value.keys.has(rowKey)
}

const isSelectedAll = computed(() => {
	if (!props.useSelection || tableData.value.length === 0) return false
	return tableData.value.every((row) => isRowSelected(row))
})

const isIndeterminate = computed(() => {
	if (!props.useSelection || tableData.value.length === 0) return false
	const selectedCount = tableData.value.filter((row) => isRowSelected(row)).length
	return selectedCount > 0 && selectedCount < tableData.value.length
})

const headerCheckboxRef = ref<any>(null)

const onToggleSelectAll = (checked?: boolean | 'indeterminate') => {
	const target = checked === true || (checked === undefined && !isSelectedAll.value)
	const currentSelected = Array.isArray(selected.value) ? [...selected.value] : []

	if (target) {
		tableData.value.forEach((row) => {
			if (!isRowSelected(row)) {
				currentSelected.push(row)
			}
		})
		selected.value = currentSelected
	} else {
		const pageKeys = new Set(
			tableData.value.map((r) => getRowSelectionKey(r)).filter((k) => k !== undefined)
		)
		const pageStrings = new Set(
			tableData.value
				.filter((r) => getRowSelectionKey(r) === undefined)
				.map((r) => JSON.stringify(r))
		)
		selected.value = currentSelected.filter((r) => {
			const rowKey = getRowSelectionKey(r)
			if (rowKey !== undefined) {
				return !pageKeys.has(rowKey)
			}
			return !pageStrings.has(JSON.stringify(r))
		})
	}
}

const onToggleRow = (dt: any, checked: boolean | 'indeterminate') => {
	const currentSelected = Array.isArray(selected.value) ? [...selected.value] : []

	if (checked === true) {
		if (!isRowSelected(dt)) {
			currentSelected.push(dt)
			selected.value = currentSelected
		}
	} else {
		const rowKey = getRowSelectionKey(dt)
		if (rowKey !== undefined) {
			selected.value = currentSelected.filter((item) => getRowSelectionKey(item) !== rowKey)
		} else {
			const str = JSON.stringify(dt)
			selected.value = currentSelected.filter((item) => JSON.stringify(item) !== str)
		}
	}
}

const ROW_CLICK_IGNORE_SELECTOR =
	'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [data-row-click-ignore]'

const onRowClick = (row: any, event: MouseEvent) => {
	if (!props.rowClickable || event.defaultPrevented) return

	const rowElement = event.currentTarget as HTMLElement
	if ((event.target as Element | null)?.closest?.(ROW_CLICK_IGNORE_SELECTOR)) return

	// Dragging to select text in the row also ends in a click
	const selection = window.getSelection()
	if (selection?.type === 'Range' && rowElement.contains(selection.anchorNode)) return

	emits('row-click', row)
}

const onRowEnter = (row: any) => {
	if (props.rowClickable) emits('row-click', row)
}

// Pagination information calculations
const totalRecords = computed(() => {
	if (props.pagination?.totalRecords !== undefined) {
		return Number(props.pagination.totalRecords)
	}
	if (props.pagination?.total !== undefined) {
		return Number(props.pagination.total)
	}
	return tableData.value.length
})

const currentPage = computed(() => {
	if (internalCurrentPage.value !== null) {
		return internalCurrentPage.value
	}
	if (props.pagination?.currentPage !== undefined) {
		return Number(props.pagination.currentPage)
	}
	if (props.pagination?.offset !== undefined && rowsPerPage.value > 0) {
		return Math.floor(Number(props.pagination.offset) / rowsPerPage.value) + 1
	}
	return 1
})
const rowsPerPage = computed(() => Number(props.pagination?.rows ?? props.pagination?.limit ?? 10))

const normalizedPageSizeOptions = computed(() => {
	const set = new Set(props.pageSizeOptions.filter((n) => Number.isFinite(n) && n > 0))
	if (rowsPerPage.value > 0) {
		set.add(rowsPerPage.value)
	}
	return Array.from(set).sort((a, b) => a - b)
})

const updateRowsPerPage = (value: unknown) => {
	const nextRows = Number(value)
	if (!Number.isFinite(nextRows) || nextRows <= 0 || nextRows === rowsPerPage.value) return
	internalCurrentPage.value = 1
	emits('update:page', {
		limit: nextRows,
		offset: 0,
		page: 1
	})
}

const fromRecord = computed(() => {
	if (totalRecords.value === 0) return 0
	return (currentPage.value - 1) * rowsPerPage.value + 1
})

const toRecord = computed(() => {
	if (totalRecords.value === 0) return 0
	return Math.min(currentPage.value * rowsPerPage.value, totalRecords.value)
})

watch(
	[() => totalRecords.value, () => rowsPerPage.value, () => props.loading, () => props.hasError],
	([total, rows, isLoading, hasError]) => {
		if (isLoading || hasError) return
		if (total > 0 && rows > 0) {
			const maxPage = Math.ceil(total / rows)
			if (currentPage.value > maxPage) {
				updatePage(maxPage, props.pagination)
			}
		} else if (total === 0 && currentPage.value > 1) {
			updatePage(1, props.pagination)
		}
	}
)
</script>

<template>
	<section class="patrolli-table w-full flex flex-col min-h-0">
		<ScrollAreaRoot
			class="patrolli-table-container viewport-lock-table relative w-full overflow-hidden flex flex-col min-h-0 max-h-[65dvh] rounded-lg border border-[#D8D9DB] dark:border-border bg-white dark:bg-card shadow-xs"
		>
			<ScrollAreaViewport class="w-full rounded-[inherit] flex-1 min-h-0">
				<table class="w-full caption-bottom text-sm border-collapse">
					<thead
						class="bg-[#F8FAFC] dark:bg-slate-900 border-b border-[#D8D9DB] dark:border-border sticky top-0 z-10 shadow-[inset_0_-1px_0_#D8D9DB] dark:shadow-[inset_0_-1px_0_hsl(var(--border))]"
					>
						<tr class="border-b border-[#D8D9DB] dark:border-border">
							<th v-if="useSelection" class="w-12 px-4 py-3 text-center align-middle">
								<div class="flex items-center justify-center">
									<UiCheckbox
										ref="headerCheckboxRef"
										:class="{ 'is-indeterminate': isIndeterminate }"
										:checked="isIndeterminate ? 'indeterminate' : isSelectedAll"
										@update:checked="onToggleSelectAll"
									/>
								</div>
							</th>

							<template v-for="column in columns" :key="column.key">
								<th
									class="px-4 py-3 text-left align-middle font-semibold text-xs tracking-wider text-[#616468] dark:text-muted-foreground uppercase select-none"
								>
									<slot
										:name="`head.${column.key}`"
										:data="column"
										:sort="() => handleSort(column)"
									>
										<div
											:class="[
												alignClassMap(column),
												{ 'cursor-pointer select-none': column.sortable }
											]"
											class="flex items-center justify-between gap-2"
											@click="handleSort(column)"
										>
											<div class="flex-1">
												{{ column.title ?? column.key }}
											</div>

											<div
												v-if="column.sortable"
												class="inline-flex items-center"
											>
												<UiIcon
													v-if="
														currentSortKey === column.key &&
														currentSortOrder === 'asc'
													"
													name="sort-ascending"
													color="primary"
													size="16px"
												/>
												<UiIcon
													v-else-if="
														currentSortKey === column.key &&
														currentSortOrder === 'desc'
													"
													name="sort-descending"
													color="primary"
													size="16px"
												/>
												<UiIcon
													v-else
													name="sort"
													size="16px"
													class="opacity-40 hover:opacity-100 transition-opacity"
												/>
											</div>
										</div>
									</slot>
								</th>
							</template>

							<th
								v-if="useAction"
								class="px-4 py-3 text-right align-middle font-semibold text-xs tracking-wider text-[#616468] dark:text-muted-foreground uppercase"
							>
								<slot name="head.action">
									<div class="text-right">ACTIONS</div>
								</slot>
							</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-[#EBEBEF] dark:divide-border/60">
						<tr v-if="loading && loadingPosition === 'top'">
							<td :colspan="colspanlength">
								<AppLoading container-height="32px" />
							</td>
						</tr>

						<template
							v-for="(dt, index) in tableData"
							:key="getRowSelectionKey(dt) ?? index"
						>
							<tr
								class="transition-colors"
								:class="[
									isRowSelected(dt)
										? 'is-selected bg-sky-100/50 hover:bg-sky-100/60 dark:bg-sky-900/40 dark:hover:bg-sky-900/60'
										: 'hover:bg-sky-100/40 dark:hover:bg-sky-950/40',
									rowClickable &&
										'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
								]"
								:tabindex="rowClickable ? 0 : undefined"
								@click="onRowClick(dt, $event)"
								@keydown.enter.self.prevent="onRowEnter(dt)"
							>
								<td
									v-if="useSelection"
									data-row-click-ignore
									class="w-12 px-4 py-3.5 text-center align-middle cursor-default"
								>
									<div class="flex items-center justify-center">
										<UiCheckbox
											:checked="isRowSelected(dt)"
											@update:checked="(val) => onToggleRow(dt, val)"
										/>
									</div>
								</td>

								<template v-for="column in props.columns" :key="column.key">
									<td class="px-4 py-3.5 align-middle text-sm text-foreground">
										<div :class="alignClassMap(column)">
											<slot :name="`col.${column.key}`" :data="dt">
												{{ dt[column.key] }}
											</slot>
										</div>
									</td>
								</template>

								<td
									v-if="useAction"
									data-row-click-ignore
									class="px-4 py-3.5 align-middle text-right cursor-default"
								>
									<slot name="col.action" :data="dt">
										<div class="text-right">Action</div>
									</slot>
								</td>
							</tr>
						</template>

						<tr v-if="!loading && tableData.length === 0">
							<td :colspan="colspanlength" class="!py-12">
								<slot name="no-data">
									<div
										class="flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-1.5"
									>
										<div class="text-sm font-medium">
											{{
												hasError
													? 'Failed to load data.'
													: 'Sorry! Data not found.'
											}}
										</div>
									</div>
								</slot>
							</td>
						</tr>

						<tr v-if="loading && loadingPosition === 'bottom'">
							<td :colspan="colspanlength">
								<AppLoading container-height="32px" />
							</td>
						</tr>
					</tbody>
				</table>
			</ScrollAreaViewport>
			<ScrollBar orientation="vertical" class="z-20" />
			<ScrollBar orientation="horizontal" class="z-20" />
			<ScrollAreaCorner />
		</ScrollAreaRoot>

		<div
			v-if="!props.noPagination && props.pagination"
			class="patrolli-pagination-footer shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3 mt-4"
		>
			<div
				v-if="!props.hidePageSizeSelector || !props.hidePaginationInfo"
				class="flex flex-wrap items-center justify-center sm:justify-start gap-3"
			>
				<div
					v-if="!props.hidePageSizeSelector"
					class="pagination-size-selector flex items-center gap-2 text-xs text-muted-foreground"
				>
					<span class="whitespace-nowrap">Show</span>
					<UiSelect
						:model-value="String(rowsPerPage)"
						@update:model-value="updateRowsPerPage"
					>
						<UiSelectTrigger class="h-8 w-[70px] text-xs" aria-label="Rows per page">
							<UiSelectValue />
						</UiSelectTrigger>
						<UiSelectContent side="top">
							<UiSelectItem
								v-for="size in normalizedPageSizeOptions"
								:key="size"
								:value="String(size)"
							>
								{{ size }}
							</UiSelectItem>
						</UiSelectContent>
					</UiSelect>
				</div>

				<div
					v-if="!props.hidePaginationInfo"
					class="pagination-info text-xs text-muted-foreground whitespace-nowrap"
				>
					<slot
						name="pagination-info"
						:from="fromRecord"
						:to="toRecord"
						:total="totalRecords"
					>
						Showing
						<span class="pagination-info-highlight font-semibold text-foreground"
							>{{ fromRecord }}-{{ toRecord }}</span
						>
						of
						<span class="pagination-info-highlight font-semibold text-foreground">{{
							totalRecords
						}}</span>
						{{ entityLabel }}
					</slot>
				</div>
			</div>
			<div v-else class="hidden sm:block"></div>

			<UiPagination
				:total="totalRecords"
				:items-per-page="rowsPerPage"
				:page="currentPage"
				:sibling-count="1"
				show-edges
				class="w-full sm:w-auto flex justify-center sm:justify-end"
				@update:page="updatePage($event, props.pagination)"
			>
				<UiPaginationList
					v-slot="{ items }"
					class="flex flex-wrap items-center justify-center gap-1"
				>
					<UiPaginationFirst class="hidden sm:inline-flex" />
					<UiPaginationPrev />
					<template v-for="(item, index) in items" :key="index">
						<UiPaginationListItem
							v-if="item.type === 'page'"
							:value="item.value"
							as-child
						>
							<UiButton
								class="min-w-8 h-8 px-2"
								:variant="item.value === currentPage ? 'default' : 'outline'"
								size="sm"
							>
								{{ item.value }}
							</UiButton>
						</UiPaginationListItem>
						<UiPaginationEllipsis v-else />
					</template>
					<UiPaginationNext />
					<UiPaginationLast class="hidden sm:inline-flex" />
				</UiPaginationList>
			</UiPagination>
		</div>
	</section>
</template>
