// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { FormMode } from '@@/shared/types/app.type'
import { ItemCategory } from '@@/shared/types/item.type'
import {
	appendCloneSuffix,
	getFormTitle,
	isCreateLikeMode,
	isEditOrCloneMode,
	stripSensitiveValues
} from '@/app/helpers/clone.helper'
import { endpointHints } from '@/app/services/forms/ui-hints/endpoint.hints'
import { getItemCategory } from '@/app/helpers/item.helper'

describe('clone.helper', () => {
	describe('isCreateLikeMode', () => {
		it('returns true for ADD and CLONE, false for UPDATE', () => {
			expect(isCreateLikeMode(FormMode.ADD)).toBe(true)
			expect(isCreateLikeMode(FormMode.CLONE)).toBe(true)
			expect(isCreateLikeMode(FormMode.UPDATE)).toBe(false)
		})
	})

	describe('isEditOrCloneMode', () => {
		it('returns true for UPDATE and CLONE, false for ADD', () => {
			expect(isEditOrCloneMode(FormMode.UPDATE)).toBe(true)
			expect(isEditOrCloneMode(FormMode.CLONE)).toBe(true)
			expect(isEditOrCloneMode(FormMode.ADD)).toBe(false)
		})
	})

	describe('getFormTitle', () => {
		it('returns Create, Clone, or Edit title for the given entity', () => {
			expect(getFormTitle(FormMode.ADD, 'Endpoint')).toBe('Create Endpoint')
			expect(getFormTitle(FormMode.CLONE, 'Endpoint')).toBe('Clone Endpoint')
			expect(getFormTitle(FormMode.UPDATE, 'Endpoint')).toBe('Edit Endpoint')
		})
	})

	describe('appendCloneSuffix', () => {
		it('appends " - CLONE" suffix to a valid name', () => {
			expect(appendCloneSuffix('ABC123')).toBe('ABC123 - CLONE')
			expect(appendCloneSuffix('  My Config  ')).toBe('My Config - CLONE')
		})

		it('returns empty string for empty or nullish names', () => {
			expect(appendCloneSuffix('')).toBe('')
			expect(appendCloneSuffix('   ')).toBe('')
			expect(appendCloneSuffix(null)).toBe('')
			expect(appendCloneSuffix(undefined)).toBe('')
		})
	})

	describe('stripSensitiveValues', () => {
		it('replaces nested masked sensitive objects with empty strings without mutating source', () => {
			const source = {
				type: 'snmp_v3',
				config: {
					address: '10.0.0.1:161',
					community: { set: 'secret-handle-1' },
					security_model: {
						config: {
							authentication: {
								protocol: 'sha256',
								passphrase: { set: 'secret-handle-2' }
							},
							privacy: {
								protocol: 'aes128',
								passphrase: { set: 'secret-handle-3' }
							}
						}
					},
					security_models: [
						{
							username: 'user1',
							passphrase: { set: 'secret-handle-4' }
						}
					],
					nonSecretSetObject: { set: 'val', extra: 1 }
				}
			}

			const stripped = stripSensitiveValues(source)

			expect(stripped.config.address).toBe('10.0.0.1:161')
			expect(stripped.config.community).toBe('')
			expect(stripped.config.security_model.config.authentication.protocol).toBe('sha256')
			expect(stripped.config.security_model.config.authentication.passphrase).toBe('')
			expect(stripped.config.security_model.config.privacy.passphrase).toBe('')
			expect(stripped.config.security_models[0]?.username).toBe('user1')
			expect(stripped.config.security_models[0]?.passphrase).toBe('')
			expect(stripped.config.nonSecretSetObject).toEqual({ set: 'val', extra: 1 })

			// Verify source immutability
			expect(source.config.community).toEqual({ set: 'secret-handle-1' })
			expect(source.config.security_model.config.authentication.passphrase).toEqual({
				set: 'secret-handle-2'
			})
			stripped.config.address = '10.0.0.2:161'
			expect(source.config.address).toBe('10.0.0.1:161')
		})

		it('also clears plain-string fields marked sensitive/password in ui-hints', () => {
			const source = {
				type: 'snmp_v1',
				config: {
					address: '192.168.1.105:161',
					community: 'source-secret'
				}
			}

			const stripped = stripSensitiveValues(source, endpointHints)

			expect(stripped.config.address).toBe('192.168.1.105:161')
			expect(stripped.config.community).toBe('')
			expect(source.config.community).toBe('source-secret')
		})

		it('supports dotted rootPath and empty rootPath when resolving ui-hints', () => {
			const nestedHints = {
				'outer.config.secret_key': { sensitive: true },
				top_secret: { widget: 'password' as const }
			}

			const nestedSource = {
				public_key: 'keep-me',
				secret_key: 'strip-me'
			}
			const strippedNested = stripSensitiveValues(nestedSource, nestedHints, 'outer.config')
			expect(strippedNested.public_key).toBe('keep-me')
			expect(strippedNested.secret_key).toBe('')

			const rootSource = {
				visible: 'ok',
				top_secret: 'hidden'
			}
			const strippedRoot = stripSensitiveValues(rootSource, nestedHints, '')
			expect(strippedRoot.visible).toBe('ok')
			expect(strippedRoot.top_secret).toBe('')
		})
	})

	describe('getItemCategory in CLONE mode', () => {
		it('treats cloned APPLIED_TEMPLATE items as HOST_ONLY', () => {
			const appliedItem = {
				host_id: 'host-1',
				template_id: 'tpl-1',
				template_item_id: 'tpl-item-1'
			}
			expect(getItemCategory(appliedItem, FormMode.UPDATE, false)).toBe(
				ItemCategory.APPLIED_TEMPLATE
			)
			expect(getItemCategory(appliedItem, FormMode.CLONE, false)).toBe(ItemCategory.HOST_ONLY)
		})
	})
})
