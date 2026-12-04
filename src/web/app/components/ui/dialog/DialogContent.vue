<script setup lang="ts">
import {
	DialogClose,
	DialogContent,
	type DialogContentEmits,
	type DialogContentProps,
	DialogOverlay,
	DialogPortal,
	useForwardPropsEmits
} from 'reka-ui'
import { computed, type HTMLAttributes } from 'vue'
import { cn } from '@/app/lib/utils'
import Icon from '@/components/ui/icon/Icon.vue'

const props = defineProps<
	DialogContentProps & { class?: HTMLAttributes['class']; overlayClass?: HTMLAttributes['class'] }
>()
const emits = defineEmits<DialogContentEmits>()

const delegatedProps = computed(() => {
	const { class: _, overlayClass: __, ...delegated } = props
	return delegated
})

const forwarded = useForwardPropsEmits(delegatedProps, emits)

function preventOutsideDismiss(event: any) {
	const originalEvent = event.detail?.originalEvent
	const rawTarget = originalEvent?.target || event.target
	const target = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement
	if (
		target?.closest?.('.select-dropdown-teleported, [data-sonner-toaster], [data-sonner-toast]')
	) {
		event.preventDefault()
	}
}
</script>

<template>
	<DialogPortal>
		<DialogOverlay
			:class="
				cn(
					'fixed inset-0 z-50 bg-black/60 backdrop-blur-xs data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
					props.overlayClass
				)
			"
		/>
		<DialogContent
			v-bind="forwarded"
			:class="
				cn(
					'fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border border-border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg nokey nowheel nodrag nopan',
					props.class
				)
			"
			@pointer-down-outside="preventOutsideDismiss"
			@interact-outside="preventOutsideDismiss"
			@focus-outside="preventOutsideDismiss"
		>
			<slot />

			<DialogClose
				class="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground"
			>
				<Icon name="close" size="18px" />
				<span class="sr-only">Close</span>
			</DialogClose>
		</DialogContent>
	</DialogPortal>
</template>
