// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import {
	findClusterInList,
	getClusterListSignature,
	isClusterSelectionLocked,
	isPipelineBuilderPath,
	normalizeClusterParam,
	resolveClusterFromList,
	resolvePipelineBuilderCluster,
	resolveRecordCluster,
	resolveValidCluster,
	makeClusterCompositeKey,
	parseClusterCompositeKey
} from '@/app/helpers/cluster.helper'

describe('cluster.helper', () => {
	const clusters = [
		{ name: 'cluster-a', alias: 'a', label: 'Cluster A', value: '/cluster-a' },
		{ name: 'cluster-b', alias: 'b', label: 'Cluster B', value: '/cluster-b' }
	]

	describe('normalizeClusterParam', () => {
		it('trims strings and returns undefined for empty or nullish values', () => {
			expect(normalizeClusterParam('  cluster-a  ')).toBe('cluster-a')
			expect(normalizeClusterParam('   ')).toBeUndefined()
			expect(normalizeClusterParam(null)).toBeUndefined()
			expect(normalizeClusterParam(undefined)).toBeUndefined()
		})

		it('returns the first non-empty trimmed entry from array params', () => {
			expect(normalizeClusterParam(['', '  ', ' cluster-b '])).toBe('cluster-b')
			expect(normalizeClusterParam([null, ''])).toBeUndefined()
		})
	})

	describe('findClusterInList & resolveClusterFromList', () => {
		it('matches by name, alias, label, or value with or without leading slash', () => {
			expect(findClusterInList('cluster-a', clusters)?.name).toBe('cluster-a')
			expect(resolveClusterFromList('cluster-a', clusters)).toBe('/cluster-a')
			expect(resolveClusterFromList('/cluster-a', clusters)).toBe('/cluster-a')
			expect(resolveClusterFromList('b', clusters)).toBe('/cluster-b')
			expect(resolveClusterFromList('Cluster B', clusters)).toBe('/cluster-b')
		})

		it('returns null for unknown or empty values', () => {
			expect(findClusterInList('unknown', clusters)).toBeUndefined()
			expect(resolveClusterFromList('unknown', clusters)).toBeNull()
			expect(resolveClusterFromList('', clusters)).toBeNull()
		})
	})

	describe('isPipelineBuilderPath', () => {
		it('matches pipeline builder routes and ignores other routes', () => {
			expect(isPipelineBuilderPath('/pipeline/pipe-1/builder/canvas-1')).toBe(true)
			expect(isPipelineBuilderPath('/pipeline/pipe-1/builder')).toBe(true)
			expect(isPipelineBuilderPath('/pipeline/pipe-1')).toBe(false)
			expect(isPipelineBuilderPath('/configuration/host')).toBe(false)
		})
	})

	describe('resolveValidCluster', () => {
		it('keeps activeClusterUrl when present in availableClusters and falls back otherwise', () => {
			expect(resolveValidCluster('/cluster-b', clusters)).toBe('/cluster-b')
			expect(resolveValidCluster('/stale', clusters)).toBe('/cluster-a')
			expect(resolveValidCluster(null, clusters)).toBe('/cluster-a')
			expect(resolveValidCluster('/stale', [{ name: 'empty', value: '' }, ...clusters])).toBe(
				'/cluster-a'
			)
			expect(resolveValidCluster('/cluster-a', [])).toBeNull()
		})

		it('normalizes non-canonical cluster names and aliases to canonical value', () => {
			expect(resolveValidCluster('cluster-b', clusters)).toBe('/cluster-b')
			expect(resolveValidCluster('b', clusters)).toBe('/cluster-b')
			expect(resolveValidCluster('Cluster B', clusters)).toBe('/cluster-b')
		})
	})

	describe('isClusterSelectionLocked & getClusterListSignature & resolveRecordCluster', () => {
		it('locks selection when readonly or when at most one cluster exists', () => {
			expect(isClusterSelectionLocked(clusters, false)).toBe(false)
			expect(isClusterSelectionLocked(clusters, true)).toBe(true)
			expect(isClusterSelectionLocked([clusters[0]], false)).toBe(true)
			expect(isClusterSelectionLocked([], false)).toBe(true)
		})

		it('builds comma-separated cluster value signature', () => {
			expect(getClusterListSignature(clusters)).toBe('/cluster-a,/cluster-b')
			expect(getClusterListSignature([{ name: 'empty' }, clusters[1]])).toBe(',/cluster-b')
		})

		it('resolves cluster from record metadata in priority order', () => {
			expect(
				resolveRecordCluster({
					cluster_url: '/cluster-a',
					cluster_name: 'cluster-b',
					clusters: ['cluster-c']
				})
			).toBe('/cluster-a')
			expect(
				resolveRecordCluster({ cluster_name: 'cluster-b', clusters: ['cluster-c'] })
			).toBe('cluster-b')
			expect(resolveRecordCluster({ clusters: ['cluster-c'] })).toBe('cluster-c')
			expect(resolveRecordCluster({})).toBeUndefined()
			expect(resolveRecordCluster(null)).toBeUndefined()
		})
	})

	describe('resolvePipelineBuilderCluster', () => {
		it('resolves valid queryCluster including array values', () => {
			expect(
				resolvePipelineBuilderCluster({
					queryCluster: ['', 'cluster-b'],
					activeClusterUrl: '/cluster-a',
					availableClusters: clusters
				})
			).toBe('/cluster-b')
		})

		it('falls back to fallbackClusterUrl then activeClusterUrl when queryCluster is invalid', () => {
			expect(
				resolvePipelineBuilderCluster({
					queryCluster: 'stale',
					fallbackClusterUrl: 'cluster-b',
					activeClusterUrl: '/cluster-a',
					availableClusters: clusters
				})
			).toBe('/cluster-b')

			expect(
				resolvePipelineBuilderCluster({
					queryCluster: 'stale',
					fallbackClusterUrl: 'also-stale',
					activeClusterUrl: '/cluster-b',
					availableClusters: clusters
				})
			).toBe('/cluster-b')
		})

		it('ignores queryCluster when readonly or single-cluster', () => {
			expect(
				resolvePipelineBuilderCluster({
					queryCluster: 'cluster-b',
					activeClusterUrl: '/cluster-a',
					availableClusters: clusters,
					readonly: true
				})
			).toBe('/cluster-a')

			expect(
				resolvePipelineBuilderCluster({
					queryCluster: 'cluster-b',
					activeClusterUrl: '/stale',
					availableClusters: [clusters[0]]
				})
			).toBe('/cluster-a')
		})

		it('returns null when availableClusters is empty', () => {
			expect(
				resolvePipelineBuilderCluster({
					queryCluster: 'cluster-b',
					activeClusterUrl: '/cluster-a',
					availableClusters: []
				})
			).toBeNull()
		})
	})

	describe('makeClusterCompositeKey & parseClusterCompositeKey', () => {
		it('builds and parses composite keys with and without clusterUrl', () => {
			expect(makeClusterCompositeKey('h-1', '/alpha')).toBe('/alpha::h-1')
			expect(makeClusterCompositeKey('h-1')).toBe('::h-1')
			expect(makeClusterCompositeKey('h-1', null)).toBe('::h-1')

			expect(parseClusterCompositeKey('/alpha::h-1')).toEqual({
				clusterUrl: '/alpha',
				id: 'h-1'
			})
			expect(parseClusterCompositeKey('::h-1')).toEqual({
				clusterUrl: undefined,
				id: 'h-1'
			})
			expect(parseClusterCompositeKey('h-1')).toEqual({
				id: 'h-1'
			})
		})
	})
})
