// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { formatItemRetry } from '@/app/helpers/item.helper'
import ItemModalDetail from '@/components/configuration/items/ModalDetail.vue'
import TemplateItemModalDetail from '@/components/configuration/template-items/ModalDetail.vue'

const dialogStubs = {
	UiDialog: { template: '<div><slot /></div>' },
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<div><slot /></div>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiBadge: { template: '<span class="badge"><slot /></span>' },
	UiButton: { template: '<button><slot /></button>' },
	UiIcon: true
}

describe('formatItemRetry', () => {
	it('should return "-" for null, undefined, or empty object', () => {
		expect(formatItemRetry(null)).toBe('-')
		expect(formatItemRetry(undefined)).toBe('-')
		expect(formatItemRetry({})).toBe('-')
	})

	it('should format default-like retry settings concisely', () => {
		expect(
			formatItemRetry({
				max_retries: 2,
				initial_interval: 30000,
				max_interval: 0,
				multiplier: 1,
				jitter: 0,
				clamp_to_schedule: true
			})
		).toBe('2 retries, 30000ms initial, 1x, clamp: Yes')
	})

	it('should include max_interval and jitter when greater than 0 and handle singular/zero retries', () => {
		expect(
			formatItemRetry({
				max_retries: 1,
				initial_interval: 5000,
				max_interval: 60000,
				multiplier: 2,
				jitter: 0.2,
				clamp_to_schedule: false
			})
		).toBe('1 retry, 5000ms initial, max 60000ms, 2x, jitter 0.2, clamp: No')

		expect(formatItemRetry({ max_retries: 0 })).toBe('No retries')
	})
})

describe('Item ModalDetail rendering', () => {
	it('should render resolved_retry cleanly and exclude duplicate resolved_config, resolved_config_embed, and resolved_labels rows', () => {
		const pinia = createPinia()
		setActivePinia(pinia)

		const wrapper = mount(ItemModalDetail, {
			props: {
				showModal: true,
				item: {
					item_id: 'item-1',
					host_id: 'host-1',
					template_id: null,
					type: 'snmp_walk',
					resolved_name: 'OSPF Walk',
					resolved_config: { chunk_size: 100, poll_worker_count: 2 },
					resolved_config_embed: {
						type: 'snmp_walk',
						config: { chunk_size: 100, poll_worker_count: 2 }
					},
					resolved_labels: { env: 'prod' },
					resolved_retry: {
						max_retries: 3,
						initial_interval: 10000,
						max_interval: 60000,
						multiplier: 2,
						jitter: 0.1,
						clamp_to_schedule: false
					}
				} as any
			},
			global: {
				plugins: [pinia],
				stubs: dialogStubs
			}
		})

		const text = wrapper.text()
		expect(text).toContain('resolved retry')
		expect(text).toContain('3 retries, 10000ms initial, max 60000ms, 2x, jitter 0.1, clamp: No')
		expect(text).not.toContain('"max_retries"')

		expect(text).not.toContain('resolved config')
		expect(text).not.toContain('resolved config embed')
		expect(text).not.toContain('resolved labels')

		expect(text).toContain('Type Config:')
		expect(text).toContain('"chunk_size": 100')
		expect(text).toContain('Host Specific')
		expect(text).toContain('env : prod')
	})
})

describe('Template Item ModalDetail rendering', () => {
	it('should format resolved_retry and exclude duplicate resolved_config, resolved_config_embed, and resolved_labels rows', () => {
		const pinia = createPinia()
		setActivePinia(pinia)

		const wrapper = mount(TemplateItemModalDetail, {
			props: {
				showModal: true,
				item: {
					item_id: 'tpl-item-1',
					template_id: 'tpl-1',
					type: 'icmp',
					resolved_name: 'Ping Template',
					resolved_config: { count: 3, interval: 200 },
					resolved_config_embed: {
						type: 'icmp',
						config: { count: 3, interval: 200 }
					},
					resolved_labels: { tier: 'core' },
					resolved_retry: {
						max_retries: 2,
						initial_interval: 30000,
						max_interval: 0,
						multiplier: 1,
						jitter: 0,
						clamp_to_schedule: true
					}
				} as any
			},
			global: {
				plugins: [pinia],
				stubs: dialogStubs
			}
		})

		const text = wrapper.text()
		expect(text).toContain('resolved retry')
		expect(text).toContain('2 retries, 30000ms initial, 1x, clamp: Yes')
		expect(text).not.toContain('"max_retries"')

		expect(text).not.toContain('resolved config')
		expect(text).not.toContain('resolved config embed')
		expect(text).not.toContain('resolved labels')

		expect(text).toContain('Type Config:')
		expect(text).toContain('"count": 3')
		expect(text).toContain('tier : core')
	})
})
