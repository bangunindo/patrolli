<!--
SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya

SPDX-License-Identifier: AGPL-3.0-only
-->

<script setup lang="ts">
import authApi from '@/app/api/auth.api'
import appHelper from '@/app/helpers/app.helper'
import AppInputCluster from '@/components/app/input/AppInputCluster.vue'
import { useBranding } from '@/composables/useBranding'
import { useAppStore } from '@/stores/app.store'
import { useAuthStore } from '@/stores/auth.store'
import type { ILoginBody } from '@@/shared/types/auth.type'
import type { IOidcPublicConfig } from '@@/shared/types/oidc.type'
import { extractClusterFromRedirectPath, sanitizeRedirectPath } from '@@/shared/utils/redirect'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'

definePageMeta({
	layout: 'auth',
	requiresAuth: false
})

const route = useRoute()
const appStore = useAppStore()
const authStore = useAuthStore()
const { productName, logoLightUrl } = useBranding()

const safeRedirect = computed(() => sanitizeRedirectPath(route.query.redirect))

const formLoading = ref<boolean>(false)
const selectedCluster = ref<string | null>(null)

const usernameInput = reactive({
	name: 'b-login-form__email',
	value: '',
	status: null,
	message: '',
	required: true
})

const passwordInput = reactive({
	name: 'b-login-form__password',
	value: '',
	status: null,
	message: '',
	required: true
})
const passwordView = ref<boolean>(true)
const togglePasswordView = () => {
	passwordView.value = !passwordView.value
}

const defaultOidcConfig: IOidcPublicConfig = {
	enabled: false,
	display_name: 'SSO'
}

const { data: oidcConfigResponse } = await useFetch<{
	success: boolean
	data?: IOidcPublicConfig
}>('/api/auth/oidc/config', {
	default: () => ({ success: true, data: defaultOidcConfig })
})

const oidcConfig = computed<IOidcPublicConfig>(() => {
	const res = oidcConfigResponse.value
	return res?.success && res.data ? res.data : defaultOidcConfig
})

onMounted(async () => {
	if (appStore.availableClusters.length === 0) {
		await authStore.refreshUserClusters()
	}
	const redirectCluster = extractClusterFromRedirectPath(safeRedirect.value)
	const resolvedRedirectCluster = redirectCluster
		? appHelper.resolveClusterValue(redirectCluster)
		: null
	const defaultCluster = resolvedRedirectCluster || appHelper.getDefaultClusterValue()
	if (defaultCluster) {
		selectedCluster.value = defaultCluster
	}
})

const doLogin = async () => {
	try {
		formLoading.value = true
		const payload: ILoginBody = {
			username: usernameInput.value,
			password: passwordInput.value
		}

		await authStore.login(payload, selectedCluster.value || undefined)
		if (authStore.authenticated) {
			const redirectCluster = extractClusterFromRedirectPath(safeRedirect.value)
			const resolvedRedirectCluster = redirectCluster
				? appHelper.resolveClusterValue(redirectCluster)
				: null
			const hasUnresolvedRedirectCluster =
				Boolean(redirectCluster) && !resolvedRedirectCluster
			const changedClusterFromRedirect =
				Boolean(resolvedRedirectCluster) &&
				Boolean(selectedCluster.value) &&
				selectedCluster.value !== resolvedRedirectCluster
			await navigateTo(
				hasUnresolvedRedirectCluster || changedClusterFromRedirect
					? '/'
					: safeRedirect.value || '/'
			)
		}
	} catch (error) {
		console.error(error)
	} finally {
		formLoading.value = false
	}
}

const oidcLoading = ref<boolean>(false)
const loginWithOidc = async () => {
	try {
		oidcLoading.value = true
		const response = await authApi.getOidcLoginUrl(safeRedirect.value ?? undefined)
		if (response && response.data?.url) {
			window.location.href = response.data.url
		} else {
			throw new Error('No login URL returned from server')
		}
	} catch (error) {
		console.error(error)
		oidcLoading.value = false
	}
}
</script>

<template>
	<div
		class="w-full max-w-[480px] bg-white border border-[#E2E8F0] rounded-2xl sm:rounded-3xl lg:rounded-[24px] p-6 sm:p-8 lg:p-10 shadow-[0px_18px_42px_-12px_rgba(0,0,0,0.35)] backdrop-blur-md transition-all duration-200"
	>
		<div class="flex flex-col items-center mb-4">
			<img
				:src="logoLightUrl"
				:alt="productName"
				class="h-6 sm:h-7 w-auto max-w-[200px] object-contain select-none mb-3"
			/>
			<h1
				class="text-2xl sm:text-[18px] font-bold leading-tight text-[#0F172A] tracking-tight"
			>
				Sign In
			</h1>
		</div>

		<form
			id="kr-login-form"
			method="POST"
			class="flex flex-col gap-4"
			@submit.prevent="doLogin"
		>
			<AppInputCluster
				v-model="selectedCluster"
				label="Cluster"
				label-class="font-bold text-sm text-[#2D3036] mb-1 block"
				placeholder="Cluster 1"
				:required="true"
			/>

			<div class="flex flex-col gap-1.5">
				<label class="font-bold text-sm text-[#2D3036] dark:text-foreground">
					Username <span v-if="usernameInput.required" class="text-rose-500">*</span>
				</label>
				<UiInput
					v-model="usernameInput.value"
					type="text"
					placeholder="Enter your username"
					:name="usernameInput.name"
				/>
				<span v-if="usernameInput.message" class="text-xs text-rose-500">
					{{ usernameInput.message }}
				</span>
			</div>

			<div class="flex flex-col gap-1.5">
				<label class="font-bold text-sm text-[#2D3036] dark:text-foreground">
					Password <span v-if="passwordInput.required" class="text-rose-500">*</span>
				</label>
				<div class="relative w-full">
					<UiInput
						v-model="passwordInput.value"
						:type="passwordView ? 'password' : 'text'"
						placeholder="Your password"
						:name="passwordInput.name"
						class="pr-10"
					/>
					<UiButton
						type="button"
						variant="ghost"
						size="icon"
						class="h-7 w-7 absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
						@click="togglePasswordView"
					>
						<UiIcon :name="passwordView ? 'eye-off' : 'eye'" class="w-4 h-4" />
					</UiButton>
				</div>
				<span v-if="passwordInput.message" class="text-xs text-rose-500">
					{{ passwordInput.message }}
				</span>
			</div>

			<UiButton
				id="kr-login-form__submit-btn"
				type="submit"
				class="w-full"
				:disabled="formLoading"
			>
				<UiIcon v-if="formLoading" name="loading" class="w-4 h-4 mr-2 animate-spin" />
				Sign in
			</UiButton>

			<template v-if="oidcConfig.enabled">
				<div class="relative flex items-center justify-center my-1">
					<div class="border-t border-[#E2E8F0] dark:border-border w-full absolute"></div>
					<span
						class="bg-white dark:bg-card px-3 text-xs text-[#64748B] dark:text-muted-foreground font-normal relative z-10 select-none"
					>
						Or continue with
					</span>
				</div>

				<UiButton
					id="kr-login-form__oidc-btn"
					type="button"
					variant="outline"
					class="w-full bg-background"
					:disabled="oidcLoading"
					@click="loginWithOidc"
				>
					<UiIcon v-if="oidcLoading" name="loading" class="w-4 h-4 mr-2 animate-spin" />
					Sign in with {{ oidcConfig.display_name }}
				</UiButton>
			</template>
		</form>
	</div>
</template>
