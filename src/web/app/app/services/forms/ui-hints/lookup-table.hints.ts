// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import type { UiHint } from '@@/shared/types/dynamic-form.type'

export const csvDelimiterOptions = [
	{ label: 'Comma (,)', value: ',' },
	{ label: 'Semicolon (;)', value: ';' },
	{ label: 'Tab', value: '\t' },
	{ label: 'Pipe (|)', value: '|' }
]

// Optional numbers have no default here: core fills them in, the placeholder shows its value
export const lookupTableHints: Record<string, UiHint> = {
	name: { order: 1, placeholder: 'Name of lookup table' },
	adm_status: { order: 2, label: 'Status', widget: 'switch' },
	labels: { order: 3, label: 'Labels', widget: 'label', emptyPolicy: 'empty-object' },
	source: {
		order: 4,
		discriminatorLabel: 'Source Type',
		discriminatorPlaceholder: 'Select source type...',
		optionsOrder: ['processor', 'file', 'bgp']
	},
	key: {
		order: 5,
		discriminatorLabel: 'Key Type',
		discriminatorPlaceholder: 'Select key type...'
	},

	// Processor
	'source.columns': { order: 1, label: 'Columns' },
	'source.columns.name': { order: 1, label: 'Column Name', placeholder: 'e.g. ip' },
	'source.columns.value_type': { order: 2, label: 'Value Type', defaultValue: 'string' },
	'source.processor.ttl': { order: 2, label: 'TTL (seconds, 0 = never)', placeholder: '3600' },
	'source.processor.max_rows': { order: 3, label: 'Max Rows', placeholder: '1000000' },

	// File
	'source.paths': { order: 1, label: 'Paths', placeholder: '/path/on/core/server.csv' },
	'source.compression': { order: 2, label: 'Compression', defaultValue: 'none' },
	'source.reload_interval': {
		order: 3,
		label: 'Reload Interval (seconds)',
		placeholder: '60'
	},
	'source.location': { hidden: true },
	// Without its own hint this would match 'source.format.type' by suffix and become 'csv'
	'source.location.type': { defaultValue: 'file_system' },
	'source.format': { order: 4, label: 'CSV Format' },
	'source.format.type': { hidden: true, defaultValue: 'csv' },
	'source.format.has_headers': { order: 1, label: 'File Has Header Row', defaultValue: true },
	'source.format.headers': { order: 2, label: 'Headers', placeholder: 'Column name' },
	'source.format.delimiter': {
		order: 3,
		label: 'Delimiter',
		widget: 'select',
		options: csvDelimiterOptions
	},
	'source.format.quote': { order: 4, label: 'Quote' },
	'source.format.escape': {
		order: 5,
		label: 'Escape Character',
		placeholder: 'Optional, e.g. \\',
		emptyPolicy: 'null'
	},
	'source.format.null_values': {
		order: 6,
		label: 'Null Values',
		placeholder: '(empty field)',
		defaultValue: [''],
		emptyPolicy: 'empty-string'
	},
	'source.format.type_cast': {
		order: 7,
		label: 'Column Types',
		keyLabel: 'Column',
		keyPlaceholder: 'Column name',
		valueDefault: 'string'
	},

	// BGP
	'source.listener': { order: 1, label: 'BGP Listener' },
	'source.bgp.max_rows': { order: 2, label: 'Max Rows', placeholder: '4000000' },

	// Key
	'key.key_columns': { label: 'Key Columns', placeholder: 'Column name' },
	'key.prefix_column': { order: 1, label: 'Prefix Column', placeholder: 'Column with CIDR text' },
	'key.partition_columns': { order: 2, label: 'Partition Columns', placeholder: 'Column name' }
}
