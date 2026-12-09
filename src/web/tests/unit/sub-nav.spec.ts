// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import SubNav from '@/components/app/navigation/SubNav.vue'
import appConstant from '@@/shared/constants/app.constant'

const mockRoute = reactive({
	path: '/user-management',
	query: {} as Record<string, string>
})

vi.mock('vue-router', () => ({
	useRoute: () => mockRoute
}))

vi.mock('@/composables/useClusterUrlSync', () => ({
	useClusterUrlSync: () => ({
		buildRouteWithCluster: (path: string) =>
			mockRoute.query.cluster ? `${path}?cluster=${mockRoute.query.cluster}` : path
	})
}))

const RouterLinkStub = {
	name: 'RouterLink',
	props: ['to'],
	template: '<a :href="to"><slot /></a>'
}

describe('SubNav', () => {
	beforeEach(() => {
		mockRoute.path = '/user-management'
		mockRoute.query = {}
	})

	it('marks User Management active on /user-management and inactive on /user-management/roles', () => {
		const wrapper = mount(SubNav, {
			props: { items: appConstant.menuNavUserManagement },
			global: { stubs: { RouterLink: RouterLinkStub } }
		})

		const links = wrapper.findAll('a')
		expect(links).toHaveLength(2)
		expect(links[0].text()).toBe('User Management')
		expect(links[0].classes()).toContain('border-primary')
		expect(links[1].text()).toBe('Role Management')
		expect(links[1].classes()).not.toContain('border-primary')
	})

	it('marks only Role Management active on /user-management/roles', () => {
		mockRoute.path = '/user-management/roles'

		const wrapper = mount(SubNav, {
			props: { items: appConstant.menuNavUserManagement },
			global: { stubs: { RouterLink: RouterLinkStub } }
		})

		const links = wrapper.findAll('a')
		expect(links[0].classes()).not.toContain('border-primary')
		expect(links[1].classes()).toContain('border-primary')
	})

	it('matches nested routes when exact is not set', () => {
		mockRoute.path = '/configuration/template/abc-123/items'

		const wrapper = mount(SubNav, {
			props: { items: appConstant.menuNavConfiguration },
			global: { stubs: { RouterLink: RouterLinkStub } }
		})

		const templateLink = wrapper.findAll('a').find((a) => a.text() === 'Templates')
		const hostLink = wrapper.findAll('a').find((a) => a.text() === 'Hosts')

		expect(templateLink?.classes()).toContain('border-primary')
		expect(hostLink?.classes()).not.toContain('border-primary')
	})

	it('preserves cluster query parameter in generated links', () => {
		mockRoute.query = { cluster: 'cluster-1' }

		const wrapper = mount(SubNav, {
			props: { items: appConstant.menuNavUserManagement },
			global: { stubs: { RouterLink: RouterLinkStub } }
		})

		const links = wrapper.findAll('a')
		expect(links[0].attributes('href')).toBe('/user-management?cluster=cluster-1')
		expect(links[1].attributes('href')).toBe('/user-management/roles?cluster=cluster-1')
	})

	it('renders optional actions and extra slots when provided', () => {
		const withoutSlots = mount(SubNav, {
			props: { items: appConstant.menuNavUserManagement },
			global: { stubs: { RouterLink: RouterLinkStub } }
		})
		expect(withoutSlots.find('[data-test="actions"]').exists()).toBe(false)

		const withSlots = mount(SubNav, {
			props: { items: appConstant.menuNavUserManagement },
			slots: {
				actions: '<button data-test="actions">Menu</button>',
				extra: '<div data-test="extra" />'
			},
			global: { stubs: { RouterLink: RouterLinkStub } }
		})
		expect(withSlots.find('[data-test="actions"]').exists()).toBe(true)
		expect(withSlots.find('[data-test="extra"]').exists()).toBe(true)
	})
})
