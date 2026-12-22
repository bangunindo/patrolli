// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { diffLines, diffWordsWithSpace } from 'diff'

export type DiffLineType = 'unchanged' | 'added' | 'removed' | 'modified' | 'empty'

export interface DiffSegment {
	value: string
	highlight: boolean
}

export interface AlignedDiffLine {
	lineNumber: number | null
	text: string
	type: DiffLineType
	hunkIndex: number | null
	segments?: DiffSegment[]
}

export interface AlignedDiffRow {
	index: number
	left: AlignedDiffLine
	right: AlignedDiffLine
	hunkIndex: number | null
}

export interface DiffHunk {
	index: number
	startRow: number
	endRow: number
	type: 'added' | 'removed' | 'modified'
}

export interface JsonDiffResult {
	rows: AlignedDiffRow[]
	hunks: DiffHunk[]
	addedCount: number
	removedCount: number
	modifiedCount: number
}

export function formatJsonForDiff(value: unknown): string {
	if (value === undefined) return ''
	return JSON.stringify(value, null, 2) ?? ''
}

function splitChangeLines(value: string): string[] {
	if (value === '') return []
	const lines = value.split('\n')
	if (value.endsWith('\n')) {
		lines.pop()
	}
	return lines
}

const MAX_INLINE_DIFF_LENGTH = 2000

function computeInlineSegments(
	leftLine: string,
	rightLine: string
): { leftSegments: DiffSegment[]; rightSegments: DiffSegment[] } | null {
	if (leftLine.length + rightLine.length > MAX_INLINE_DIFF_LENGTH) {
		return null
	}

	const parts = diffWordsWithSpace(leftLine, rightLine)
	const leftSegments: DiffSegment[] = []
	const rightSegments: DiffSegment[] = []

	for (const part of parts) {
		if (!part.added) {
			leftSegments.push({
				value: part.value,
				highlight: Boolean(part.removed)
			})
		}
		if (!part.removed) {
			rightSegments.push({
				value: part.value,
				highlight: Boolean(part.added)
			})
		}
	}

	return { leftSegments, rightSegments }
}

export function computeAlignedJsonDiff(before: unknown, after: unknown): JsonDiffResult {
	const beforeText = formatJsonForDiff(before)
	const afterText = formatJsonForDiff(after)
	const changes = diffLines(beforeText, afterText)

	const rawRows: Array<{
		left: Omit<AlignedDiffLine, 'hunkIndex'>
		right: Omit<AlignedDiffLine, 'hunkIndex'>
	}> = []
	let leftLineNo = 1
	let rightLineNo = 1
	let addedCount = 0
	let removedCount = 0
	let modifiedCount = 0

	const pushRow = (
		left: Omit<AlignedDiffLine, 'hunkIndex'>,
		right: Omit<AlignedDiffLine, 'hunkIndex'>
	) => {
		rawRows.push({ left, right })
	}

	let i = 0
	while (i < changes.length) {
		const current = changes[i]!
		const next = changes[i + 1]

		if (current.removed && next?.added) {
			const removedLines = splitChangeLines(current.value)
			const addedLines = splitChangeLines(next.value)
			const pairedCount = Math.min(removedLines.length, addedLines.length)

			for (let j = 0; j < pairedCount; j++) {
				const leftText = removedLines[j]!
				const rightText = addedLines[j]!
				const inlineSegments = computeInlineSegments(leftText, rightText)

				pushRow(
					{
						lineNumber: leftLineNo++,
						text: leftText,
						type: 'modified',
						...(inlineSegments ? { segments: inlineSegments.leftSegments } : {})
					},
					{
						lineNumber: rightLineNo++,
						text: rightText,
						type: 'modified',
						...(inlineSegments ? { segments: inlineSegments.rightSegments } : {})
					}
				)
				modifiedCount++
			}

			for (let j = pairedCount; j < removedLines.length; j++) {
				pushRow(
					{
						lineNumber: leftLineNo++,
						text: removedLines[j]!,
						type: 'removed'
					},
					{
						lineNumber: null,
						text: '',
						type: 'empty'
					}
				)
				removedCount++
			}

			for (let j = pairedCount; j < addedLines.length; j++) {
				pushRow(
					{
						lineNumber: null,
						text: '',
						type: 'empty'
					},
					{
						lineNumber: rightLineNo++,
						text: addedLines[j]!,
						type: 'added'
					}
				)
				addedCount++
			}

			i += 2
			continue
		}

		const lines = splitChangeLines(current.value)
		if (current.removed) {
			for (const line of lines) {
				pushRow(
					{
						lineNumber: leftLineNo++,
						text: line,
						type: 'removed'
					},
					{
						lineNumber: null,
						text: '',
						type: 'empty'
					}
				)
				removedCount++
			}
		} else if (current.added) {
			for (const line of lines) {
				pushRow(
					{
						lineNumber: null,
						text: '',
						type: 'empty'
					},
					{
						lineNumber: rightLineNo++,
						text: line,
						type: 'added'
					}
				)
				addedCount++
			}
		} else {
			for (const line of lines) {
				pushRow(
					{
						lineNumber: leftLineNo++,
						text: line,
						type: 'unchanged'
					},
					{
						lineNumber: rightLineNo++,
						text: line,
						type: 'unchanged'
					}
				)
			}
		}

		i++
	}

	const hunks: DiffHunk[] = []
	const rows: AlignedDiffRow[] = []

	let rowIdx = 0
	while (rowIdx < rawRows.length) {
		const raw = rawRows[rowIdx]!
		const isChanged = raw.left.type !== 'unchanged' || raw.right.type !== 'unchanged'

		if (!isChanged) {
			rows.push({
				index: rowIdx,
				left: { ...raw.left, hunkIndex: null },
				right: { ...raw.right, hunkIndex: null },
				hunkIndex: null
			})
			rowIdx++
			continue
		}

		const hunkIndex = hunks.length
		const startRow = rowIdx
		let hasAdded = false
		let hasRemoved = false
		let hasModified = false

		while (rowIdx < rawRows.length) {
			const cur = rawRows[rowIdx]!
			const curChanged = cur.left.type !== 'unchanged' || cur.right.type !== 'unchanged'
			if (!curChanged) break

			if (cur.left.type === 'modified' || cur.right.type === 'modified') hasModified = true
			if (cur.right.type === 'added') hasAdded = true
			if (cur.left.type === 'removed') hasRemoved = true

			rows.push({
				index: rowIdx,
				left: { ...cur.left, hunkIndex },
				right: { ...cur.right, hunkIndex },
				hunkIndex
			})
			rowIdx++
		}

		const endRow = rowIdx - 1
		let hunkType: DiffHunk['type'] = 'modified'
		if (!hasModified && hasAdded && !hasRemoved) {
			hunkType = 'added'
		} else if (!hasModified && hasRemoved && !hasAdded) {
			hunkType = 'removed'
		}

		hunks.push({
			index: hunkIndex,
			startRow,
			endRow,
			type: hunkType
		})
	}

	return {
		rows,
		hunks,
		addedCount,
		removedCount,
		modifiedCount
	}
}
