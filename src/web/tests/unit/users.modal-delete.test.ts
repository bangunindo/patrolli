// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import ModalDeleteUser from '@/components/users/ModalDeleteUser.vue'
import { useAppStore } from '@/stores/app.store'
import { useUsersStore } from '@/stores/users.store'
import type { IUserRecord } from '@@/shared/types/user.type'

const DIALOG_STUBS = {
	UiDialog: {
		props: ['open'],
		template: '<div v-if="open" data-test="dialog"><slot /></div>'
	},
	UiDialogContent: { template: '<div><slot /></div>' },
	UiDialogHeader: { template: '<div><slot /></div>' },
	UiDialogTitle: { template: '<h2><slot /></h2>' },
	UiDialogFooter: { template: '<div><slot /></div>' },
	UiButton: {
		props: ['disabled', 'variant', 'size'],
		emits: ['click'],
		template:
			'<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
	},
	UiIcon: true
}

function makeUser(overrides: Partial<IUserRecord> = {}): IUserRecord {
	return {
		user_id: 'user-1',
		username: 'alice',
		display_name: 'Alice',
		email: 'alice@example.com',
		allow_sso: true,
		sso_linked: false,
		role_id: 'role-1',
		role_name: 'Member',
		adm_status: 1,
		last_updated: '2026-12-01T00:00:00Z',
		...overrides
	}
}

describe('ModalDeleteUser copy and warning banner', () => {
	let pinia: ReturnType<typeof createPinia>

	beforeEach(() => {
		pinia = createPinia()
		setActivePinia(pinia)
	})

	it('displays single-cluster Activate Account description for inactive users', async () => {
		const usersStore = useUsersStore()
		usersStore.toggleModalDelete(true, makeUser({ adm_status: 0 }), 'activate')

		const wrapper = mount(ModalDeleteUser, {
			global: {
				plugins: [pinia],
				stubs: DIALOG_STUBS
			}
		})
		await flushPromises()

		const normalizedText = wrapper.text().replace(/\s+/g, ' ').trim()
		expect(normalizedText).toContain(
			'Re-enable this account. User data and access on this cluster will be restored.'
		)
		expect(normalizedText).not.toContain('across clusters')
	})

	it('renders the warning banner with cluster name when cluster metadata is present', async () => {
		const appStore = useAppStore()
		appStore.setAvailableClusters([
			{ name: 'Cluster 1', label: 'Cluster 1', value: '/cluster-1', alias: 'cluster-1' }
		])
		const usersStore = useUsersStore()
		usersStore.toggleModalDelete(
			true,
			makeUser({ cluster_name: 'Cluster 1', cluster_url: '/cluster-1' }),
			'deactivate'
		)

		const wrapper = mount(ModalDeleteUser, {
			global: {
				plugins: [pinia],
				stubs: DIALOG_STUBS
			}
		})
		await flushPromises()

		const bannerText = wrapper.find('p.text-amber-900').text().replace(/\s+/g, ' ').trim()
		expect(bannerText).toBe(
			'This action will affect the user on the assigned cluster (Cluster 1).'
		)
	})

	it('renders the warning banner without trailing space before the period when no cluster metadata exists', async () => {
		const usersStore = useUsersStore()
		usersStore.toggleModalDelete(true, makeUser(), 'deactivate')

		const wrapper = mount(ModalDeleteUser, {
			global: {
				plugins: [pinia],
				stubs: DIALOG_STUBS
			}
		})
		await flushPromises()

		const bannerText = wrapper.find('p.text-amber-900').text().replace(/\s+/g, ' ').trim()
		expect(bannerText).toBe('This action will affect the user on the assigned cluster.')
	})
})
