// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { z } from 'zod'
import {
	CreateHostItemRequest,
	CreateListenerRequest,
	CreateSinkRequest,
	Http,
	ItemConfig,
	Listener
} from '@@/shared/generated/patrolliAPI.schemas.type'
import { introspectField, introspectZodSchema } from '@/app/services/forms/zod-introspector'
import { itemHints } from '@/app/services/forms/ui-hints/item.hints'
import { listenerHints } from '@/app/services/forms/ui-hints/listener.hints'
import { sinkHints } from '@/app/services/forms/ui-hints/sink.hints'
import { AutoFormAdapter } from '@/app/services/forms/auto-adapter'
import DynamicZodForm from '@/components/app/dynamic-zod-form/DynamicZodForm.vue'
import SinkForm from '@/components/configuration/sinks/Form.vue'
import AppInputSelect from '@/components/app/input/AppInputSelect.vue'
import AppInputText from '@/components/app/input/AppInputText.vue'

setActivePinia(createPinia())

describe('Collector Module Listener & Sink Form Dynamic Form Integration', () => {
	describe('Collector Module: Listener', () => {
		it('should introspect ItemConfig listener with method discriminator on match_strategy', () => {
			const desc = introspectField('config', ItemConfig, [], itemHints)
			expect(desc.widget).toBe('discriminated-union')
			expect(desc.unionDiscriminator).toBe('type')

			const listenerBranch = desc.unionBranches?.['listener']
			expect(listenerBranch).toBeDefined()

			// Listener branch has config (Listener object)
			const listenerConfigDesc = listenerBranch?.find((d) => d.name === 'config')
			expect(listenerConfigDesc).toBeDefined()

			// Inside Listener object: match_strategy
			const matchStrategyDesc = listenerConfigDesc?.children?.find(
				(d) => d.name === 'match_strategy'
			)
			expect(matchStrategyDesc).toBeDefined()
			expect(matchStrategyDesc?.widget).toBe('discriminated-union')
			expect(matchStrategyDesc?.unionDiscriminator).toBe('method')
			expect(matchStrategyDesc?.unionNoneMode).toBe('branch')

			// Options order follows hints: none, source_ips, endpoint_source_ip, attribute_match
			const optionValues = matchStrategyDesc?.options?.map((o) => o.value)
			expect(optionValues).toEqual([
				'none',
				'source_ips',
				'endpoint_source_ip',
				'attribute_match'
			])

			// source_ips branch has config: array-string
			const sourceIpsBranch = matchStrategyDesc?.unionBranches?.['source_ips']
			expect(sourceIpsBranch).toBeDefined()
			const sourceIpsConfig = sourceIpsBranch?.find((d) => d.name === 'config')
			expect(sourceIpsConfig?.widget).toBe('array-string')
			expect(sourceIpsConfig?.label).toBe('Source IPs')

			// attribute_match branch has config: attribute-filter
			const attrMatchBranch = matchStrategyDesc?.unionBranches?.['attribute_match']
			expect(attrMatchBranch).toBeDefined()
			const attrMatchConfig = attrMatchBranch?.find((d) => d.name === 'config')
			expect(attrMatchConfig?.widget).toBe('attribute-filter')
			expect(attrMatchConfig?.label).toBe('Match Filter')
		})

		it('should validate Host Item draft with match_strategy source_ips via AutoFormAdapter', () => {
			const draft = {
				name: 'Listener Item',
				schedule: '10s',
				timeout_ms: 1000,
				flags: 0,
				adm_status: 1,
				labels: {},
				config: {
					type: 'listener',
					config: {
						match_strategy: {
							method: 'source_ips',
							config: ['192.168.1.1', '10.0.0.1']
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateHostItemRequest, draft, itemHints)
			expect(res.success).toBe(true)
			if (res.success) {
				expect(res.data.config).toEqual({
					type: 'listener',
					config: {
						expect_every: null,
						ip_stats: null,
						match_strategy: {
							method: 'source_ips',
							config: ['192.168.1.1', '10.0.0.1']
						},
						unforwarded: 'process'
					}
				})
			}
		})

		it('should validate Host Item draft with match_strategy none via AutoFormAdapter', () => {
			const draft = {
				name: 'Listener Item None',
				schedule: '10s',
				timeout_ms: 1000,
				flags: 0,
				adm_status: 1,
				labels: {},
				config: {
					type: 'listener',
					config: {
						match_strategy: {
							method: 'none'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateHostItemRequest, draft, itemHints)
			expect(res.success).toBe(true)
			if (res.success) {
				expect(res.data.config).toEqual({
					type: 'listener',
					config: {
						expect_every: null,
						ip_stats: null,
						match_strategy: {
							method: 'none'
						},
						unforwarded: 'process'
					}
				})
			}
		})

		it('should emit { method: "none" } and pass validation when switching match_strategy away from none and back to none', async () => {
			const wrapper = mount(DynamicZodForm, {
				props: {
					schema: CreateHostItemRequest,
					hints: itemHints,
					initialData: {
						name: 'Listener Item',
						schedule: '30s',
						timeout_ms: 1000,
						flags: 0,
						adm_status: 1,
						labels: {},
						config: {
							type: 'listener',
							config: {}
						}
					}
				},
				global: {
					stubs: {
						'b-icon': true,
						'b-button': true,
						'b-alert': true,
						'b-switch': true
					}
				}
			})

			await flushPromises()

			const findMatchStrategySelect = () =>
				wrapper
					.findAllComponents(AppInputSelect)
					.find((s) => s.props('label') === 'Match Strategy')

			const matchSelect = findMatchStrategySelect()
			expect(matchSelect).toBeDefined()
			expect(matchSelect!.props('modelValue')).toBe('none')

			// Switch away from 'none' to 'source_ips'
			await matchSelect!.vm.$emit('update:modelValue', 'source_ips')
			await flushPromises()
			expect(findMatchStrategySelect()!.props('modelValue')).toBe('source_ips')

			// Switch back to 'none'
			await findMatchStrategySelect()!.vm.$emit('update:modelValue', 'none')
			await flushPromises()
			expect(findMatchStrategySelect()!.props('modelValue')).toBe('none')

			// Validate and submit: must succeed with { method: 'none' } instead of failing with null
			const vm = wrapper.vm as any
			vm.validateAndSubmit()
			await flushPromises()

			expect(wrapper.emitted('error')).toBeUndefined()
			const submitted = wrapper.emitted('submit')
			expect(submitted).toBeDefined()
			expect((submitted![0][0] as any).config).toEqual({
				type: 'listener',
				config: {
					expect_every: null,
					ip_stats: null,
					match_strategy: {
						method: 'none'
					},
					unforwarded: 'process'
				}
			})
		})

		it('should handle union none modes consistently across explicit branch, optional-only, and nullable unions', async () => {
			// 1. Explicit 'none' branch (Listener.match_strategy)
			const listenerDraft = AutoFormAdapter.toDraft(Listener, null, {
				match_strategy: {
					discriminatorField: 'method',
					discriminatorDefault: 'none'
				}
			})
			expect(listenerDraft.match_strategy).toEqual({ method: 'none' })
			expect(AutoFormAdapter.toRequest(Listener, listenerDraft).success).toBe(true)

			// 2. Optional-only union without null or 'none' branch -> undefined (not null)
			const OptionalOnlySchema = z.object({
				strategy: z
					.union([
						z.object({ type: z.literal('a'), val: z.string() }),
						z.object({ type: z.literal('b'), count: z.number() })
					])
					.optional()
			})
			const optDesc = introspectZodSchema(OptionalOnlySchema)[0]
			expect(optDesc.unionNoneMode).toBe('undefined')

			const optDraft = AutoFormAdapter.toDraft(OptionalOnlySchema, null)
			expect(optDraft.strategy).toBeUndefined()
			expect(
				AutoFormAdapter.deepSanitize({ strategy: {} }, OptionalOnlySchema).strategy
			).toBeUndefined()

			const optionalOrderHints = {
				strategy: {
					optionsOrder: ['a', 'b', 'none'],
					discriminatorDefault: 'a'
				}
			}
			const optWrapper = mount(DynamicZodForm, {
				props: {
					schema: OptionalOnlySchema,
					hints: optionalOrderHints,
					initialData: {}
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(optWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			await optWrapper.findComponent(AppInputSelect).vm.$emit('update:modelValue', 'a')
			await flushPromises()
			expect(optWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('a')
			await optWrapper.findComponent(AppInputSelect).vm.$emit('update:modelValue', 'none')
			await flushPromises()
			expect(optWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			;(optWrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(optWrapper.emitted('error')).toBeUndefined()
			expect(optWrapper.emitted('submit')?.[0]?.[0]).toEqual({})

			// 3. Nullable union (Http.auth) -> null
			const httpAuthDesc = introspectZodSchema(Http).find((d) => d.name === 'auth')
			expect(httpAuthDesc?.unionNoneMode).toBe('null')
			const httpDraft = AutoFormAdapter.toDraft(Http, { url: 'http://localhost' })
			expect(httpDraft.auth).toBeNull()
			expect(AutoFormAdapter.toRequest(Http, httpDraft).success).toBe(true)

			// 4. Explicit 'none' branch with child fields still renders its child fields
			const NoneBranchWithFieldsSchema = z.object({
				policy: z.union([
					z.object({ method: z.literal('none'), reason: z.string() }),
					z.object({ method: z.literal('strict'), level: z.number() })
				])
			})
			const noneFieldsWrapper = mount(DynamicZodForm, {
				props: {
					schema: NoneBranchWithFieldsSchema,
					initialData: { policy: { method: 'none', reason: 'bypass' } }
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(noneFieldsWrapper.text()).toContain('Reason')

			// 5. Dirty null on optional-only union normalizes to undefined even when 'none' is not first
			const dirtyNullWrapper = mount(DynamicZodForm, {
				props: {
					schema: OptionalOnlySchema,
					hints: optionalOrderHints,
					initialData: { strategy: null }
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(dirtyNullWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			;(dirtyNullWrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(dirtyNullWrapper.emitted('error')).toBeUndefined()
			expect(dirtyNullWrapper.emitted('submit')?.[0]?.[0]).toEqual({})

			// 6. z.union([..., z.undefined()]) marks field optional (not nullable, not required)
			const UnionWithUndefinedSchema = z.object({
				mode: z.union([
					z.object({ type: z.literal('fast') }),
					z.object({ type: z.literal('safe') }),
					z.undefined()
				])
			})
			const undefDesc = introspectZodSchema(UnionWithUndefinedSchema)[0]
			expect(undefDesc.isNullable).toBe(false)
			expect(undefDesc.isOptional).toBe(true)
			expect(undefDesc.required).toBe(false)
			expect(undefDesc.unionNoneMode).toBe('undefined')
		})

		it('should normalize uninitialized undefined and empty objects for nullable-only and optional-only unions', async () => {
			const NullableOnlySchema = z.object({
				strategy: z.union([
					z.null(),
					z.object({ type: z.literal('a'), val: z.string() }),
					z.object({ type: z.literal('b'), count: z.number() })
				])
			})

			// 1. Nullable-only union with missing key (undefined) normalizes to null when targetBranch is 'none'
			const missingKeyWrapper = mount(DynamicZodForm, {
				props: {
					schema: NullableOnlySchema,
					initialData: {}
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(missingKeyWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			;(missingKeyWrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(missingKeyWrapper.emitted('error')).toBeUndefined()
			expect(missingKeyWrapper.emitted('submit')?.[0]?.[0]).toEqual({ strategy: null })

			// 2. Nullable-only union with dirty empty object ({}) normalizes to null when targetBranch is 'none'
			const dirtyNullableWrapper = mount(DynamicZodForm, {
				props: {
					schema: NullableOnlySchema,
					initialData: { strategy: {} }
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(dirtyNullableWrapper.findComponent(AppInputSelect).props('modelValue')).toBe(
				'none'
			)
			;(dirtyNullableWrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(dirtyNullableWrapper.emitted('error')).toBeUndefined()
			expect(dirtyNullableWrapper.emitted('submit')?.[0]?.[0]).toEqual({ strategy: null })

			// 3. Optional-only union with dirty empty object ({}) normalizes to undefined when targetBranch is 'none'
			const OptionalOnlySchema = z.object({
				strategy: z
					.union([
						z.object({ type: z.literal('a'), val: z.string() }),
						z.object({ type: z.literal('b'), count: z.number() })
					])
					.optional()
			})
			const dirtyOptionalWrapper = mount(DynamicZodForm, {
				props: {
					schema: OptionalOnlySchema,
					initialData: { strategy: {} }
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(dirtyOptionalWrapper.findComponent(AppInputSelect).props('modelValue')).toBe(
				'none'
			)
			;(dirtyOptionalWrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(dirtyOptionalWrapper.emitted('error')).toBeUndefined()
			expect(dirtyOptionalWrapper.emitted('submit')?.[0]?.[0]).toEqual({})

			// 4. Nullable-only union with undefined and non-'none' discriminatorDefault initializes that branch
			const defaultBranchWrapper = mount(DynamicZodForm, {
				props: {
					schema: NullableOnlySchema,
					hints: {
						strategy: {
							discriminatorDefault: 'a'
						}
					},
					initialData: {}
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()
			expect(defaultBranchWrapper.findComponent(AppInputSelect).props('modelValue')).toBe('a')
		})

		it('should detect and switch an explicit none branch on externally-tagged unions', async () => {
			const ExternalNoneBranchSchema = z.object({
				policy: z.union([
					z.object({ strict: z.object({ level: z.number() }) }),
					z.object({ none: z.object({ reason: z.string() }) })
				])
			})

			const policyDesc = introspectZodSchema(ExternalNoneBranchSchema)[0]
			expect(policyDesc.unionTagMode).toBe('external')
			expect(policyDesc.unionNoneMode).toBe('branch')

			const wrapper = mount(DynamicZodForm, {
				props: {
					schema: ExternalNoneBranchSchema,
					initialData: { policy: { none: { reason: 'bypass' } } }
				},
				global: {
					stubs: { 'b-icon': true, 'b-button': true, 'b-alert': true }
				}
			})
			await flushPromises()

			expect(wrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			expect(wrapper.text()).toContain('Reason')
			;(wrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(wrapper.emitted('error')).toBeUndefined()
			expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
				policy: { none: { reason: 'bypass' } }
			})

			await wrapper.findComponent(AppInputSelect).vm.$emit('update:modelValue', 'strict')
			await flushPromises()
			expect(wrapper.findComponent(AppInputSelect).props('modelValue')).toBe('strict')
			expect(wrapper.text()).toContain('Level')

			await wrapper.findComponent(AppInputSelect).vm.$emit('update:modelValue', 'none')
			await flushPromises()
			expect(wrapper.findComponent(AppInputSelect).props('modelValue')).toBe('none')
			expect(wrapper.text()).toContain('Reason')

			await wrapper.findComponent(AppInputText).vm.$emit('update:modelValue', 'manual')
			await flushPromises()
			;(wrapper.vm as any).validateAndSubmit()
			await flushPromises()
			expect(wrapper.emitted('error')).toBeUndefined()
			expect(wrapper.emitted('submit')?.[1]?.[0]).toEqual({
				policy: { none: { reason: 'manual' } }
			})
		})
	})

	describe('Sink Form: CreateSinkRequest', () => {
		it('should introspect CreateSinkRequest with channel (ZodIntersection) and config', () => {
			const descriptors = introspectZodSchema(CreateSinkRequest, [], sinkHints)

			// Channel descriptor
			const channelDesc = descriptors.find((d) => d.name === 'channel')
			expect(channelDesc).toBeDefined()
			expect(channelDesc?.widget).toBe('discriminated-union')
			expect(channelDesc?.unionDiscriminator).toBe('type')

			const channelOptions = channelDesc?.options?.map((o) => o.value)
			expect(channelOptions).toEqual(['disk', 'memory'])

			// Disk branch properties
			const diskBranch = channelDesc?.unionBranches?.['disk']
			expect(diskBranch).toBeDefined()
			const diskCompression = diskBranch?.find((d) => d.name === 'compression')
			expect(diskCompression).toBeDefined()
			expect(diskCompression?.label).toBe('Compression Type')

			// Memory branch properties
			const memoryBranch = channelDesc?.unionBranches?.['memory']
			expect(memoryBranch).toBeDefined()
			const memBufferSize = memoryBranch?.find((d) => d.name === 'channel_buffer_size')
			expect(memBufferSize).toBeDefined()
			expect(memBufferSize?.label).toBe('Channel Buffer Size')

			// Config descriptor
			const configDesc = descriptors.find((d) => d.name === 'config')
			expect(configDesc).toBeDefined()
			expect(configDesc?.widget).toBe('discriminated-union')
			expect(configDesc?.unionDiscriminator).toBe('type')

			const configOptions = configDesc?.options?.map((o) => o.value)
			expect(configOptions).toEqual(['file', 'kafka', 'open_telemetry', 'clickhouse'])

			// Kafka branch
			const kafkaBranch = configDesc?.unionBranches?.['kafka']
			expect(kafkaBranch).toBeDefined()
			const kafkaConfig = kafkaBranch?.find((d) => d.name === 'config')
			expect(kafkaConfig).toBeDefined()
			const kafkaTopic = kafkaConfig?.children?.find((d) => d.name === 'topic')
			expect(kafkaTopic?.label).toBe('Topic')

			// Protocol options
			const securityDesc = kafkaConfig?.children?.find((d) => d.name === 'security')
			const protocolDesc = securityDesc?.children?.find((d) => d.name === 'protocol')
			expect(protocolDesc).toBeDefined()
			expect(protocolDesc?.label).toBe('Security Protocol')
			expect(protocolDesc?.options?.map((o) => o.value)).toEqual([
				'plaintext',
				'ssl',
				'sasl_plaintext',
				'sasl_ssl'
			])

			// SSL and SASL visibleWhen
			const sslDesc = kafkaConfig?.children?.find((d) => d.name === 'ssl')
			expect(sslDesc).toBeDefined()
			expect(sslDesc?.hints?.group).toBe('Kafka SSL Settings')
			expect(sslDesc?.hints?.visibleWhen).toBeDefined()
			expect(typeof sslDesc?.hints?.visibleWhen).toBe('string')
			expect(sslDesc?.hints?.visibleWhen).toContain("'ssl'")
			expect(sslDesc?.hints?.visibleWhen).toContain("'sasl_ssl'")

			const saslDesc = kafkaConfig?.children?.find((d) => d.name === 'sasl')
			expect(saslDesc).toBeDefined()
			expect(saslDesc?.hints?.group).toBe('Kafka SASL Settings')
			expect(saslDesc?.hints?.visibleWhen).toBeDefined()
			expect(typeof saslDesc?.hints?.visibleWhen).toBe('string')
			expect(saslDesc?.hints?.visibleWhen).toContain("'sasl_plaintext'")
			expect(saslDesc?.hints?.visibleWhen).toContain("'sasl_ssl'")
		})

		it('should validate CreateSinkRequest draft via AutoFormAdapter', () => {
			const draft = {
				name: 'Sink Production',
				adm_status: 1,
				worker_count: 2,
				labels: {},
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				channel: {
					type: 'disk',
					compression: 'none',
					max_disk_size: 1000000,
					max_memtable_size: 500000,
					non_blocking: false,
					worker_count: 1
				},
				config: {
					type: 'file',
					config: {
						path: '/tmp/output.log',
						throttle: 10
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateSinkRequest, draft, sinkHints)
			expect(res.success).toBe(true)
			if (res.success) {
				expect(res.data.channel.type).toBe('disk')
				expect(res.data.config.type).toBe('file')
			}
		})

		it('should introspect optional union distribution on ClickHouse sink with none option', () => {
			const desc = introspectField('config', CreateSinkRequest.shape.config, [], sinkHints)
			const clickhouseBranch = desc.unionBranches?.['clickhouse']
			expect(clickhouseBranch).toBeDefined()
			const clickhouseConfig = clickhouseBranch?.find((d) => d.name === 'config')
			expect(clickhouseConfig).toBeDefined()
			const distDesc = clickhouseConfig?.children?.find((d) => d.name === 'distribution')
			expect(distDesc).toBeDefined()
			expect(distDesc?.widget).toBe('discriminated-union')
			const optValues = distDesc?.options?.map((o) => o.value)
			expect(optValues).toContain('none')
		})

		it('should validate Kafka Sink with plaintext protocol and clean ssl & sasl to null via AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Kafka Plaintext Sink',
				adm_status: 1,
				worker_count: 1,
				labels: '',
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				channel: {
					type: 'memory',
					channel_buffer_size: 1000,
					non_blocking: false
				},
				config: {
					type: 'kafka',
					config: {
						hosts: ['kafka-broker:9092'],
						topic: 'events',
						format: 'json_otlp_batch',
						security: {
							protocol: 'plaintext'
						},
						ssl: {
							ca_cert_path: '/etc/ssl/ca.pem',
							insecure_skip_verify: false
						},
						sasl: {
							mechanism: 'plain',
							username: 'user',
							password: 'pass'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateSinkRequest, draft, sinkHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.security.protocol).toBe('plaintext')
				expect(cfg.ssl).toBeNull()
				expect(cfg.sasl).toBeNull()
			}
		})

		it('should validate Kafka Sink with ssl protocol via AutoFormAdapter.toRequest', () => {
			const validSslDraft = {
				name: 'Kafka SSL Sink',
				adm_status: 1,
				worker_count: 1,
				labels: '',
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				channel: {
					type: 'memory',
					channel_buffer_size: 1000,
					non_blocking: false
				},
				config: {
					type: 'kafka',
					config: {
						hosts: ['kafka-broker:9093'],
						topic: 'secure-events',
						format: 'json_otlp_batch',
						security: {
							protocol: 'ssl'
						},
						ssl: {
							ca_cert_path: '/etc/ssl/ca.pem',
							cert_path: '/etc/ssl/client.pem',
							key_path: '/etc/ssl/client.key',
							insecure_skip_verify: false
						},
						sasl: {
							mechanism: 'plain',
							username: 'should_be_cleared',
							password: 'pwd'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateSinkRequest, validSslDraft, sinkHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.security.protocol).toBe('ssl')
				expect(cfg.ssl).not.toBeNull()
				expect(cfg.ssl.ca_cert_path).toBe('/etc/ssl/ca.pem')
				expect(cfg.sasl).toBeNull()
			}

			// SSL without ssl block or ca_cert_path is rejected
			const missingSslDraft = {
				...validSslDraft,
				config: {
					type: 'kafka',
					config: {
						...validSslDraft.config.config,
						ssl: null
					}
				}
			}
			const resMissing = AutoFormAdapter.toRequest(
				CreateSinkRequest,
				missingSslDraft,
				sinkHints
			)
			expect(resMissing.success).toBe(false)
			if (!resMissing.success) {
				expect(resMissing.issues['config.config.ssl']).toContain(
					"Protocol 'ssl' requires SSL encryption"
				)
			}
		})

		it('should validate Kafka Sink with sasl_plaintext protocol via AutoFormAdapter.toRequest', () => {
			const validSaslDraft = {
				name: 'Kafka SASL Sink',
				adm_status: 1,
				worker_count: 1,
				labels: '',
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				channel: {
					type: 'memory',
					channel_buffer_size: 1000,
					non_blocking: false
				},
				config: {
					type: 'kafka',
					config: {
						hosts: ['kafka-broker:9094'],
						topic: 'auth-events',
						format: 'json_otlp_batch',
						security: {
							protocol: 'sasl_plaintext'
						},
						sasl: {
							mechanism: 'sha256',
							username: 'admin',
							password: 'secretpassword'
						},
						ssl: {
							ca_cert_path: '/etc/ssl/ca.pem'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateSinkRequest, validSaslDraft, sinkHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.security.protocol).toBe('sasl_plaintext')
				expect(cfg.sasl.mechanism).toBe('sha256')
				expect(cfg.sasl.username).toBe('admin')
				expect(cfg.ssl).toBeNull()
			}

			// SASL without credentials is rejected
			const invalidSaslDraft = {
				...validSaslDraft,
				config: {
					type: 'kafka',
					config: {
						...validSaslDraft.config.config,
						sasl: {
							mechanism: 'plain',
							username: '',
							password: ''
						}
					}
				}
			}
			const resInvalid = AutoFormAdapter.toRequest(
				CreateSinkRequest,
				invalidSaslDraft,
				sinkHints
			)
			expect(resInvalid.success).toBe(false)
			if (!resInvalid.success) {
				expect(resInvalid.issues['config.config.sasl']).toBeDefined()
			}
		})

		it('should validate Kafka Sink with sasl_ssl protocol (requiring ssl and sasl) via AutoFormAdapter.toRequest', () => {
			const validDraft = {
				name: 'Kafka SASL SSL Sink',
				adm_status: 1,
				worker_count: 1,
				labels: '',
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				channel: {
					type: 'memory',
					channel_buffer_size: 1000,
					non_blocking: false
				},
				config: {
					type: 'kafka',
					config: {
						hosts: ['kafka-broker:9095'],
						topic: 'secure-auth-events',
						format: 'json_otlp_batch',
						security: {
							protocol: 'sasl_ssl'
						},
						ssl: {
							insecure_skip_verify: true
						},
						sasl: {
							mechanism: 'sha512',
							username: 'admin',
							password: 'secretpassword'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateSinkRequest, validDraft, sinkHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.security.protocol).toBe('sasl_ssl')
				expect(cfg.ssl).not.toBeNull()
				expect(cfg.ssl.insecure_skip_verify).toBe(true)
				expect(cfg.sasl.mechanism).toBe('sha512')
				expect(cfg.sasl.username).toBe('admin')
			}
		})

		it('Sink Form: should reactively auto-check Use SSL and Use SASL when security protocol changes', async () => {
			const wrapper = mount(SinkForm, {
				global: {
					stubs: {
						'b-card': {
							template: '<div><slot name="header"/><slot/><slot name="footer"/></div>'
						},
						'b-icon': true,
						'b-heading': true,
						'b-flex': { template: '<div><slot/></div>' },
						'b-flex-item': { template: '<div><slot/></div>' },
						'b-button': true,
						'b-alert': true,
						'b-switch': true,
						BCheckbox: {
							name: 'BCheckbox',
							template:
								'<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', !modelValue)" /> {{ label }}</label>',
							props: ['modelValue', 'label', 'disabled']
						},
						'b-checkbox': {
							name: 'BCheckbox',
							template:
								'<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', !modelValue)" /> {{ label }}</label>',
							props: ['modelValue', 'label', 'disabled']
						},
						AppInputCluster: true,
						AppInputProcessor: true,
						AppInputText: true,
						AppInputLabel: true
					}
				}
			})

			await flushPromises()

			// 1. Change sink config type to 'kafka'
			const selects = wrapper.findAllComponents(AppInputSelect)
			const configTypeSelect = selects.find((s) => s.props('label') === 'Config Type')
			expect(configTypeSelect).toBeDefined()
			await configTypeSelect!.vm.$emit('update:modelValue', 'kafka')
			await flushPromises()

			// Find Security Protocol select
			const getProtocolSelect = () => {
				const currentSelects = wrapper.findAllComponents(AppInputSelect)
				return currentSelects.find((s) => s.props('label') === 'Security Protocol')
			}
			expect(getProtocolSelect()).toBeDefined()

			const findUnionCheckbox = (id: string) =>
				wrapper.findAllComponents({ name: 'Checkbox' }).find((c) => c.props('id') === id)

			// A. Test: protocol = 'ssl' -> auto-check Use SSL, sasl remains null
			await getProtocolSelect()!.vm.$emit('update:modelValue', 'ssl')
			await flushPromises()

			let sslCheckbox = findUnionCheckbox('union-check-config.config.ssl')
			let saslCheckbox = findUnionCheckbox('union-check-config.config.sasl')
			expect(sslCheckbox).toBeDefined()
			expect(sslCheckbox!.props('checked')).toBe(true)

			// B. Test: protocol = 'sasl_ssl' -> auto-check Use SSL and Use SASL
			await getProtocolSelect()!.vm.$emit('update:modelValue', 'sasl_ssl')
			await flushPromises()

			sslCheckbox = findUnionCheckbox('union-check-config.config.ssl')
			saslCheckbox = findUnionCheckbox('union-check-config.config.sasl')
			expect(sslCheckbox).toBeDefined()
			expect(sslCheckbox!.props('checked')).toBe(true)
			expect(saslCheckbox).toBeDefined()
			expect(saslCheckbox!.props('checked')).toBe(true)

			// C. Test: protocol = 'sasl_plaintext' -> auto-check Use SASL, ssl resets to false/null
			await getProtocolSelect()!.vm.$emit('update:modelValue', 'sasl_plaintext')
			await flushPromises()

			sslCheckbox = findUnionCheckbox('union-check-config.config.ssl')
			saslCheckbox = findUnionCheckbox('union-check-config.config.sasl')
			expect(saslCheckbox).toBeDefined()
			expect(saslCheckbox!.props('checked')).toBe(true)
			expect(sslCheckbox!.props('checked')).toBe(false)

			// D. Test: protocol = 'plaintext' -> both checkboxes return to unchecked / null
			await getProtocolSelect()!.vm.$emit('update:modelValue', 'plaintext')
			await flushPromises()

			sslCheckbox = findUnionCheckbox('union-check-config.config.ssl')
			saslCheckbox = findUnionCheckbox('union-check-config.config.sasl')
			expect(sslCheckbox!.props('checked')).toBe(false)
			expect(saslCheckbox!.props('checked')).toBe(false)
		})
	})

	describe('Listener Form: CreateListenerRequest with Netflow and Nested Address', () => {
		it('should introspect CreateListenerRequest with union Netflow and UdpListener address', () => {
			const descriptors = introspectZodSchema(CreateListenerRequest, [], listenerHints)
			const configDesc = descriptors.find((d) => d.name === 'config')
			expect(configDesc).toBeDefined()
			expect(configDesc?.widget).toBe('discriminated-union')
			expect(configDesc?.unionDiscriminator).toBe('type')

			const netflowBranch = configDesc?.unionBranches?.['netflow']
			expect(netflowBranch).toBeDefined()

			const netflowConfig = netflowBranch?.find((d) => d.name === 'config')
			expect(netflowConfig).toBeDefined()

			const listenerChild = netflowConfig?.children?.find((d) => d.name === 'listener')
			expect(listenerChild).toBeDefined()

			const addressDesc = listenerChild?.children?.find((d) => d.name === 'address')
			expect(addressDesc).toBeDefined()
			expect(addressDesc?.pathKey).toBe('config.config.listener.address')
		})

		it('should produce validation error message on nested address when emptied', () => {
			const invalidDraft = {
				name: 'My Netflow Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'netflow',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: ''
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(
				CreateListenerRequest,
				invalidDraft,
				listenerHints
			)
			expect(res.success).toBe(false)
			if (!res.success) {
				// Canonical pathKey used by descriptor
				expect(res.issues['config.config.listener.address']).toBeDefined()
				expect(res.issues['config.config.listener.address']).toContain('required')

				// Alias path using branch discriminator name
				expect(res.issues['config.netflow.listener.address']).toBeDefined()
			}
		})

		it('should successfully validate draft when nested address is properly filled', () => {
			const validDraft = {
				name: 'Valid Netflow Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'netflow',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:2055'
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, validDraft, listenerHints)
			expect(res.success).toBe(true)
			if (res.success) {
				expect(res.data.config.type).toBe('netflow')
				expect((res.data.config as any).config.listener.address).toBe('0.0.0.0:2055')
				// Labels must not be undefined to prevent API missing field labels error
				expect(res.data.labels).toEqual({})
			}
		})

		it('should ensure AutoFormAdapter produces a valid object for labels and parses json string', () => {
			// 1. Draft with empty string labels
			const draftEmptyLabels = {
				name: 'Dummy Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'dummy',
					config: {
						speed: 5,
						messages_per_batch: 100
					}
				}
			}
			const resEmpty = AutoFormAdapter.toRequest(
				CreateListenerRequest,
				draftEmptyLabels,
				listenerHints
			)
			expect(resEmpty.success).toBe(true)
			if (resEmpty.success) {
				expect(resEmpty.data.labels).toEqual({})
				// JSON stringify must not drop labels field
				const jsonStr = JSON.stringify(resEmpty.data)
				expect(jsonStr).toContain('"labels":{}')
			}

			// 2. Draft with JSON string labels
			const draftJsonLabels = {
				name: 'Dummy Listener 2',
				adm_status: 1,
				labels: JSON.stringify({ cluster: 'edge-1', tier: 'gateway' }),
				config: {
					type: 'dummy',
					config: {
						speed: 5,
						messages_per_batch: 100
					}
				}
			}
			const resJson = AutoFormAdapter.toRequest(
				CreateListenerRequest,
				draftJsonLabels,
				listenerHints
			)
			expect(resJson.success).toBe(true)
			if (resJson.success) {
				expect(resJson.data.labels).toEqual({ cluster: 'edge-1', tier: 'gateway' })
				const jsonStr = JSON.stringify(resJson.data)
				expect(jsonStr).toContain('"labels":{"cluster":"edge-1","tier":"gateway"}')
			}

			// 3. toDraft initializes labels to stringified JSON
			const initialDraft = AutoFormAdapter.toDraft(CreateListenerRequest, null, listenerHints)
			expect(initialDraft.labels).toBe('{}')

			// 4. toDraft converts backend labels object into stringified JSON for AppInputLabel
			const editDraft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{
					name: 'Existing Listener',
					adm_status: 1,
					labels: { env: 'staging' }
				},
				listenerHints
			)
			expect(editDraft.labels).toBe('{"env":"staging"}')
		})

		it('should introspect CreateListenerRequest for snmp_trap branch with appropriate default values and widgets', () => {
			const descriptors = introspectZodSchema(CreateListenerRequest, [], listenerHints)
			const configDesc = descriptors.find((d) => d.name === 'config')
			const snmpTrapBranch = configDesc?.unionBranches?.['snmp_trap']
			expect(snmpTrapBranch).toBeDefined()

			const snmpTrapConfig = snmpTrapBranch?.find((d) => d.name === 'config')
			expect(snmpTrapConfig).toBeDefined()

			// Listener address
			const listenerDesc = snmpTrapConfig?.children?.find((c) => c.name === 'listener')
			const addressDesc = listenerDesc?.children?.find((c) => c.name === 'address')
			expect(addressDesc?.defaultValue).toBe('0.0.0.0:162')

			// v2c communities
			const v2cDesc = snmpTrapConfig?.children?.find((c) => c.name === 'v2c')
			const v2cCommunitiesDesc = v2cDesc?.children?.find((c) => c.name === 'communities')
			expect(v2cCommunitiesDesc?.widget).toBe('array-string')
			expect(v2cCommunitiesDesc?.defaultValue).toEqual(['public'])

			// v3 security models
			const v3Desc = snmpTrapConfig?.children?.find((c) => c.name === 'v3')
			const secModelsDesc = v3Desc?.children?.find((c) => c.name === 'security_models')
			expect(secModelsDesc?.widget).toBe('array-object')

			// Check password widgets inside security_models
			const secConfigDesc = secModelsDesc?.children?.find((c) => c.name === 'config')
			const authDesc = secConfigDesc?.children?.find((c) => c.name === 'authentication')
			const authPassDesc = authDesc?.children?.find((c) => c.name === 'passphrase')
			expect(authPassDesc?.widget).toBe('password')

			const privDesc = secConfigDesc?.children?.find((c) => c.name === 'privacy')
			const privPassDesc = privDesc?.children?.find((c) => c.name === 'passphrase')
			expect(privPassDesc?.widget).toBe('password')
		})

		it('should produce default SNMP Trap with address and v2c community in AutoFormAdapter.toDraft', () => {
			const draft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{
					name: 'SNMP Trap Draft',
					config: {
						type: 'snmp_trap'
					}
				},
				listenerHints
			)

			expect(draft.config.type).toBe('snmp_trap')
			expect(draft.config.config.listener.address).toBe('0.0.0.0:162')
			expect(draft.batch.batch_size).toBe(1000)
			expect(draft.batch.batch_timeout).toBe(1000)
			expect(draft.config.config.v2c.communities).toEqual(['public'])
		})

		it('should validate and sanitize SNMP Trap form with v2c community in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Production Trap Listener',
				adm_status: 1,
				worker_count: 1,
				disable_cluster_forwarding: true,
				labels: '',
				config: {
					type: 'snmp_trap',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:162'
						},
						v1: { communities: [] },
						v2c: { communities: ['public', 'internal'] },
						v3: { security_models: [] }
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.listener.address).toBe('0.0.0.0:162')
				expect(cfg.v2c.communities).toEqual(['public', 'internal'])
				// Empty communities and empty security_models are sanitized to null
				expect(cfg.v1).toBeNull()
				expect(cfg.v3).toBeNull()
			}
		})

		it('should validate SNMP Trap with v3 USM security model in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'SNMP v3 Trap Listener',
				adm_status: 1,
				worker_count: 1,
				disable_cluster_forwarding: true,
				labels: '',
				config: {
					type: 'snmp_trap',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:162'
						},
						v1: { communities: [] },
						v2c: { communities: [] },
						v3: {
							security_models: [
								{
									type: 'usm',
									config: {
										username: 'trapadmin',
										authentication: {
											protocol: 'sha256',
											passphrase: 'authpassword123'
										},
										privacy: {
											protocol: 'aes128',
											passphrase: 'privpassword123'
										}
									}
								}
							]
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.v1).toBeNull()
				expect(cfg.v2c).toBeNull()
				expect(cfg.v3.security_models).toHaveLength(1)
				expect(cfg.v3.security_models[0].type).toBe('usm')
				expect(cfg.v3.security_models[0].config.username).toBe('trapadmin')
				expect(cfg.v3.security_models[0].config.authentication.passphrase).toBe(
					'authpassword123'
				)
				expect(cfg.v3.security_models[0].config.privacy.passphrase).toBe('privpassword123')
			}
		})

		it('should reject SNMP Trap if v1, v2c, and v3 are all empty in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Empty Trap Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'snmp_trap',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:162'
						},
						v1: { communities: [] },
						v2c: { communities: [] },
						v3: { security_models: [] }
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(false)
			if (!res.success) {
				expect(res.issues['config.config.v2c.communities']).toContain(
					'At least one SNMP version'
				)
			}
		})

		it('should reject SNMP v3 if privacy is configured without authentication in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Invalid v3 Trap Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'snmp_trap',
					config: {
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:162'
						},
						v3: {
							security_models: [
								{
									type: 'usm',
									config: {
										username: 'trapadmin',
										authentication: null,
										privacy: {
											protocol: 'aes128',
											passphrase: 'privpassword123'
										}
									}
								}
							]
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(false)
			if (!res.success) {
				expect(
					res.issues[
						'config.config.v3.security_models.0.config.authentication.passphrase'
					]
				).toContain('Authentication is required')
			}
		})

		it('should introspect CreateListenerRequest for open_telemetry branch with mode, batch, listener, and tls configuration', () => {
			const descriptors = introspectZodSchema(CreateListenerRequest, [], listenerHints)
			const configDesc = descriptors.find((d) => d.name === 'config')
			const otelBranch = configDesc?.unionBranches?.['open_telemetry']
			expect(otelBranch).toBeDefined()

			const otelConfig = otelBranch?.find((d) => d.name === 'config')
			expect(otelConfig).toBeDefined()

			// mode
			const modeDesc = otelConfig?.children?.find((c) => c.name === 'mode')
			expect(modeDesc?.label).toBe('Protocol Mode')
			expect(modeDesc?.defaultValue).toBe('otap')
			expect(modeDesc?.options?.map((o) => o.value)).toEqual(['otap', 'otlp', 'both'])

			// batch
			const batchDesc = descriptors.find((d) => d.name === 'batch')
			const batchSizeDesc = batchDesc?.children?.find((c) => c.name === 'batch_size')
			expect(batchSizeDesc?.label).toBe('Batch Size')
			expect(batchSizeDesc?.defaultValue).toBe(1000)

			// listener
			const listenerDesc = otelConfig?.children?.find((c) => c.name === 'listener')
			expect(listenerDesc?.children).toBeDefined()
			const addressDesc = listenerDesc?.children?.find((c) => c.name === 'address')
			expect(addressDesc?.label).toBe('Listener Address')
			expect(addressDesc?.defaultValue).toBe('0.0.0.0:4317')

			const whitelistDesc = listenerDesc?.children?.find((c) => c.name === 'ip_whitelist')
			expect(whitelistDesc?.widget).toBe('array-string')

			// tls
			const tlsDesc = otelConfig?.children?.find((c) => c.name === 'tls')
			expect(tlsDesc).toBeDefined()
			expect(tlsDesc?.hints?.group).toBe('TLS Encryption')
			// Ensure tls is not hidden by visibleWhen
			expect(tlsDesc?.hints?.visibleWhen).toBeUndefined()
		})

		it('should produce default OpenTelemetry with mode, address, and null tls in AutoFormAdapter.toDraft', () => {
			const draft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{
					name: 'OTel Listener Draft',
					config: {
						type: 'open_telemetry'
					}
				},
				listenerHints
			)

			expect(draft.config.type).toBe('open_telemetry')
			expect(draft.config.config.mode).toBe('otap')
			expect(draft.batch.batch_size).toBe(1000)
			expect(draft.batch.batch_timeout).toBe(1000)
			expect(draft.config.config.listener.address).toBe('0.0.0.0:4317')
			expect(draft.config.config.tls).toBeNull()
		})

		it('should validate and sanitize OpenTelemetry without TLS (plain TCP) in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Production OTel Listener',
				adm_status: 1,
				worker_count: 2,
				disable_cluster_forwarding: false,
				labels: '',
				batch: {
					batch_size: 1000,
					batch_timeout: 1000
				},
				retry: {
					initial_interval: 1000,
					max_elapsed: 10000,
					max_interval: 5000,
					multiplier: 2
				},
				config: {
					type: 'open_telemetry',
					config: {
						mode: 'otap',
						listener: {
							address: '0.0.0.0:4317',
							ip_whitelist: [],
							ip_blacklist: []
						},
						tls: {
							cert_path: '',
							key_path: '',
							ca_cert_path: '',
							key_password: '',
							insecure_skip_verify: false
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.mode).toBe('otap')
				expect(res.data.batch?.batch_size).toBe(1000)
				expect(cfg.listener.address).toBe('0.0.0.0:4317')
				// Empty tls is sanitized to null
				expect(cfg.tls).toBeNull()
			}
		})

		it('should validate OpenTelemetry with full TLS in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Secure OTel Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'open_telemetry',
					config: {
						mode: 'both',
						batch_size: 2000,
						batch_timeout: 500,
						listener: {
							address: '0.0.0.0:4317'
						},
						tls: {
							cert_path: '/etc/ssl/certs/server.crt',
							key_path: '/etc/ssl/private/server.key',
							ca_cert_path: '/etc/ssl/certs/ca.crt',
							insecure_skip_verify: true
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(true)
			if (res.success) {
				const cfg = (res.data.config as any).config
				expect(cfg.mode).toBe('both')
				expect(cfg.tls).not.toBeNull()
				expect(cfg.tls.cert_path).toBe('/etc/ssl/certs/server.crt')
				expect(cfg.tls.key_path).toBe('/etc/ssl/private/server.key')
				expect(cfg.tls.ca_cert_path).toBe('/etc/ssl/certs/ca.crt')
				expect(cfg.tls.insecure_skip_verify).toBe(true)
			}
		})

		it('should reject OpenTelemetry if cert_path is provided without key_path in AutoFormAdapter.toRequest', () => {
			const draft = {
				name: 'Invalid TLS OTel Listener',
				adm_status: 1,
				labels: '',
				config: {
					type: 'open_telemetry',
					config: {
						mode: 'otap',
						batch_size: 1000,
						batch_timeout: 1000,
						listener: {
							address: '0.0.0.0:4317'
						},
						tls: {
							cert_path: '/etc/ssl/certs/server.crt',
							key_path: ''
						}
					}
				}
			}

			const res = AutoFormAdapter.toRequest(CreateListenerRequest, draft, listenerHints)
			expect(res.success).toBe(false)
			if (!res.success) {
				expect(res.issues['config.config.tls.key_path']).toContain(
					'Private key path is required'
				)
			}
		})

		it('should initialize listener draft with appropriate default ports for each listener type', () => {
			const snmpDraft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{ config: { type: 'snmp_trap' } },
				listenerHints
			)
			expect(snmpDraft.config.config.listener.address).toBe('0.0.0.0:162')

			const netflowDraft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{ config: { type: 'netflow' } },
				listenerHints
			)
			expect(netflowDraft.config.config.listener.address).toBe('0.0.0.0:2055')

			const syslogDraft = AutoFormAdapter.toDraft(
				CreateListenerRequest,
				{ config: { type: 'syslog' } },
				listenerHints
			)
			expect(syslogDraft.config.config.listener.udp.address).toBe('0.0.0.0:514')
		})

		it('should not map nested worker_count error to root worker_count field', () => {
			const rootErr = AutoFormAdapter.validateField(
				CreateListenerRequest,
				'worker_count',
				{ name: 'Test', config: { type: 'dummy', config: {} } },
				listenerHints
			)
			expect(rootErr).toBeNull()
		})
	})
})
