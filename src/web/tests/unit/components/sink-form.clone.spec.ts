// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import '@/prototypes/array.prototype'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SinkForm from '@/components/configuration/sinks/Form.vue'
import { useSinksStore } from '@/stores/sinks.store'
import { FormMode } from '@@/shared/types/app.type'

vi.mock('@/app/helpers/app.helper', () => ({
	default: {
		getDefaultClusterValue: vi.fn(() => 'http://cluster-default'),
		getClusterValue: vi.fn((val?: string) => val || 'http://cluster-default')
	}
}))

describe('SinkForm CLONE initialization guard', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
	})

	it('resets isInitializing via finally even when fetchSinkById rejects', async () => {
		const pinia = createPinia()
		setActivePinia(pinia)
		const store = useSinksStore()
		const sourceSink = {
			sink_id: 'sink-err-1',
			name: 'Kafka Sink',
			adm_status: 1,
			worker_count: 1,
			cluster_url: 'http://cluster-secondary',
			config: { type: 'debug', config: {} }
		}

		store.toggleSinkModalForm(true, FormMode.CLONE, sourceSink as any)

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
		vi.spyOn(store, 'fetchSinkById').mockRejectedValue(new Error('network down'))

		const wrapper = mount(SinkForm, {
			global: {
				plugins: [pinia],
				stubs: {
					DynamicZodForm: true,
					CloneWarningBanner: true,
					AppInputCluster: true,
					AppInputText: true,
					AppInputLabel: true,
					UiButton: true,
					UiIcon: true
				}
			}
		})

		await flushPromises()
		await nextTick()

		expect(errorSpy).toHaveBeenCalledTimes(1)
		errorSpy.mockRestore()

		const vm = wrapper.vm as any
		vm.form.config = {
			type: 'kafka',
			config: {
				security: { protocol: 'plaintext' },
				ssl: null,
				sasl: null
			}
		}
		await nextTick()

		vm.form.config.config.security.protocol = 'ssl'
		await nextTick()

		expect(vm.form.config.config.ssl).toMatchObject({ ca_cert_path: '' })
	})
})
