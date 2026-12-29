// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AutoFormAdapter } from '@/app/services/forms/auto-adapter'
import { introspectZodSchema } from '@/app/services/forms/zod-introspector'
import {
	buildUnionBranchInitialValue,
	isCompatiblePrimitiveUnionValue
} from '@/app/services/forms/union.utils'
import type { FieldDescriptor } from '@@/shared/types/dynamic-form.type'

describe('auto-adapter', () => {
	const testSchema = z.object({
		name: z.string().min(1, 'Name is required'),
		retries: z.number().int().min(0).optional(),
		timeout: z.number().int().default(1000),
		description: z.string().optional(),
		override_val: z.string().nullable().optional()
	})

	describe('toRequest - Sanitization & Coercion', () => {
		it('should convert empty string to undefined for optional and numeric fields', () => {
			const rawDraft = {
				name: 'Test Endpoint',
				retries: '',
				description: ''
			}

			const result = AutoFormAdapter.toRequest(testSchema, rawDraft)
			expect(result.success).toBe(true)
			if (result.success) {
				expect(result.data.retries).toBeUndefined()
				expect(result.data.description).toBeUndefined()
			}
		})

		it('should coerce numeric strings to numbers', () => {
			const rawDraft = {
				name: 'Test Endpoint',
				retries: '5',
				timeout: '5000'
			}

			const result = AutoFormAdapter.toRequest(testSchema, rawDraft)
			expect(result.success).toBe(true)
			if (result.success) {
				expect(result.data.retries).toBe(5)
				expect(result.data.timeout).toBe(5000)
			}
		})

		it('should convert empty string to null if emptyPolicy is set to null', () => {
			const rawDraft = {
				name: 'Test Item',
				override_val: ''
			}
			const hints = {
				override_val: { emptyPolicy: 'null' as const }
			}

			const result = AutoFormAdapter.toRequest(testSchema, rawDraft, hints)
			expect(result.success).toBe(true)
			if (result.success) {
				expect(result.data.override_val).toBeNull()
			}
		})

		it('should return issues dictionary when validation fails', () => {
			const rawDraft = {
				name: '', // Required field
				retries: -1 // Min 0
			}

			const result = AutoFormAdapter.toRequest(testSchema, rawDraft)
			expect(result.success).toBe(false)
			if (!result.success) {
				expect(result.issues['name']).toBeDefined()
				expect(result.issues['retries']).toBeDefined()
			}
		})
	})

	it('keeps empty strings only in arrays that ask for them', () => {
		const schema = z.object({ kept: z.array(z.string()), dropped: z.array(z.string()) })

		const result = AutoFormAdapter.toRequest(
			schema,
			{ kept: ['', 'NULL'], dropped: ['', 'a'] },
			{ kept: { emptyPolicy: 'empty-string' } }
		)

		expect(result.data).toEqual({ kept: ['', 'NULL'], dropped: ['a'] })
	})

	describe('toDraft', () => {
		it('should populate default values from Zod schema when initial draft is empty', () => {
			const draft = AutoFormAdapter.toDraft(testSchema)
			expect(draft.timeout).toBe(1000)
			expect(draft.name).toBeUndefined()
		})

		it('should retain existing entity values', () => {
			const entity = { name: 'Existing Endpoint', timeout: 3000 }
			const draft = AutoFormAdapter.toDraft(testSchema, entity)

			expect(draft.name).toBe('Existing Endpoint')
			expect(draft.timeout).toBe(3000)
		})
	})

	describe('findUnionDiscriminatorKey verification', () => {
		it('matches actual discriminator when object also has a non-discriminator "type" field', () => {
			const unionSchema = z.union([
				z.object({
					operation: z.enum(['full']),
					type: z.string(),
					mask_with: z.string()
				}),
				z.object({
					operation: z.enum(['partial']),
					type: z.string(),
					value_regex: z.string(),
					mask_with: z.string()
				})
			])

			const res = AutoFormAdapter.toRequest(unionSchema, {
				operation: 'partial',
				type: 'custom-label',
				value_regex: 'secret',
				mask_with: '*'
			})

			expect(res.success).toBe(true)
			expect(res.data).toEqual({
				operation: 'partial',
				type: 'custom-label',
				value_regex: 'secret',
				mask_with: '*'
			})
		})
	})

	describe('toDraft intersection with union', () => {
		it('preserves left union defaults when entity has explicit undefined properties', () => {
			const intersectionSchema = z
				.union([
					z.object({
						operation: z.enum(['full']),
						mask_with: z.union([z.string(), z.number(), z.null()])
					}),
					z.object({
						operation: z.enum(['partial']),
						value_regex: z.string(),
						mask_with: z.string()
					})
				])
				.and(
					z.object({
						table: z.enum(['record', 'resource']),
						attribute_key: z.string()
					})
				)

			const draft = AutoFormAdapter.toDraft(
				intersectionSchema,
				{
					operation: 'full',
					mask_with: undefined,
					table: 'record',
					attribute_key: 'email'
				},
				{
					mask_with: { defaultValue: '*' }
				}
			)

			expect(draft).toEqual({
				operation: 'full',
				mask_with: '*',
				table: 'record',
				attribute_key: 'email'
			})
		})
	})

	describe('union.utils', () => {
		it('checks primitive-union compatibility including finite numbers', () => {
			expect(isCompatiblePrimitiveUnionValue('abc', ['string', 'number'])).toBe(true)
			expect(isCompatiblePrimitiveUnionValue(42, ['string', 'number'])).toBe(true)
			expect(isCompatiblePrimitiveUnionValue(Infinity, ['string', 'number'])).toBe(false)
			expect(isCompatiblePrimitiveUnionValue(true, ['string', 'number', 'null'])).toBe(false)
			expect(isCompatiblePrimitiveUnionValue(null, ['string', 'number', 'null'])).toBe(true)
		})

		it('builds external-tagged union initial values for object, primitive, and branchDefaults', () => {
			const descriptor: FieldDescriptor = {
				name: 'auth',
				path: ['auth'],
				pathKey: 'auth',
				label: 'Auth',
				widget: 'discriminated-union',
				zodType: 'union',
				required: true,
				isOptional: false,
				isNullable: false,
				unionTagMode: 'external',
				options: [
					{ label: 'Token', value: 'token' },
					{ label: 'Basic', value: 'basic' },
					{ label: 'Custom', value: 'custom' }
				],
				unionBranches: {
					token: [
						{
							name: 'token',
							path: ['auth', 'token'],
							pathKey: 'auth.token',
							label: 'Token',
							widget: 'text',
							zodType: 'string',
							required: true,
							isOptional: false,
							isNullable: false
						}
					],
					basic: [
						{
							name: 'username',
							path: ['auth', 'basic', 'username'],
							pathKey: 'auth.basic.username',
							label: 'Username',
							widget: 'text',
							zodType: 'string',
							required: true,
							isOptional: false,
							isNullable: false
						}
					],
					custom: []
				}
			}

			expect(buildUnionBranchInitialValue({ descriptor, branchKey: 'token' })).toEqual({
				token: ''
			})
			expect(buildUnionBranchInitialValue({ descriptor, branchKey: 'basic' })).toEqual({
				basic: {}
			})
			expect(
				buildUnionBranchInitialValue({
					descriptor,
					branchKey: 'custom',
					hint: { branchDefaults: { custom: { mode: 'mtls' } } }
				})
			).toEqual({
				custom: { mode: 'mtls' }
			})
		})

		it('falls back to default instead of copying incompatible primitive-union value on branch switch', () => {
			const descriptor: FieldDescriptor = {
				name: 'rule',
				path: ['rule'],
				pathKey: 'rule',
				label: 'Rule',
				widget: 'discriminated-union',
				zodType: 'union',
				required: true,
				isOptional: false,
				isNullable: false,
				unionDiscriminator: 'operation',
				unionTagMode: 'internal',
				unionPreserveKeys: ['attribute_key'],
				unionBranches: {
					full: [
						{
							name: 'attribute_key',
							path: ['rule', 'attribute_key'],
							pathKey: 'rule.attribute_key',
							label: 'Attribute Key',
							widget: 'text',
							zodType: 'string',
							required: true,
							isOptional: false,
							isNullable: false
						},
						{
							name: 'mask_with',
							path: ['rule', 'mask_with'],
							pathKey: 'rule.mask_with',
							label: 'Mask With',
							widget: 'primitive-union',
							zodType: 'union',
							required: true,
							isOptional: false,
							isNullable: false,
							primitiveUnionTypes: ['string', 'number', 'null'],
							defaultValue: '*'
						}
					]
				}
			}

			const switched = buildUnionBranchInitialValue({
				descriptor,
				branchKey: 'full',
				prevValue: {
					operation: 'other',
					attribute_key: 'email',
					mask_with: { nested: true }
				}
			})

			expect(switched).toEqual({
				operation: 'full',
				attribute_key: 'email',
				mask_with: '*'
			})
		})
	})

	describe('optional and nullable intersection with union', () => {
		const baseRule = z
			.union([
				z.object({
					operation: z.enum(['full']),
					mask_with: z.string()
				}),
				z.object({
					operation: z.enum(['partial']),
					value_regex: z.string(),
					mask_with: z.string()
				})
			])
			.and(
				z.object({
					attribute_key: z.string()
				})
			)

		it('preserves isOptional, unionNoneMode, and none option when wrapped with .optional()', () => {
			const schema = z.object({
				rule: baseRule.optional()
			})
			const [desc] = introspectZodSchema(schema)
			expect(desc.widget).toBe('discriminated-union')
			expect(desc.required).toBe(false)
			expect(desc.isOptional).toBe(true)
			expect(desc.isNullable).toBe(false)
			expect(desc.unionNoneMode).toBe('undefined')
			expect(desc.options?.some((opt) => opt.value === 'none')).toBe(true)
		})

		it('preserves isNullable, unionNoneMode, and none option when wrapped with .nullable()', () => {
			const schema = z.object({
				rule: baseRule.nullable()
			})
			const [desc] = introspectZodSchema(schema)
			expect(desc.widget).toBe('discriminated-union')
			expect(desc.required).toBe(false)
			expect(desc.isOptional).toBe(false)
			expect(desc.isNullable).toBe(true)
			expect(desc.unionNoneMode).toBe('null')
			expect(desc.options?.some((opt) => opt.value === 'none')).toBe(true)
		})
	})

	describe('toDraft non-nullable primitive union', () => {
		it('initializes non-nullable primitive unions to scalar defaults instead of {}', () => {
			const schema = z.object({
				strFirst: z.union([z.string(), z.number()]),
				numFirst: z.union([z.number(), z.string()])
			})

			const draft = AutoFormAdapter.toDraft(schema)
			expect(draft.strFirst).toBe('')
			expect(draft.numFirst).toBe(0)
		})
	})
})
