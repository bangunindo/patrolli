<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import type { SheetVariants } from '.'
import { reactiveOmit } from '@vueuse/core'
import {
	DialogClose,
	DialogContent,
	DialogOverlay,
	DialogPortal,
	useForwardPropsEmits
} from 'reka-ui'
import { cn } from '@/app/lib/utils'
import Icon from '@/components/ui/icon/Icon.vue'
import { sheetVariants } from '.'

interface SheetContentProps extends DialogContentProps {
	class?: HTMLAttributes['class']
	overlayClass?: HTMLAttributes['class']
	side?: SheetVariants['side']
}

defineOptions({
	inheritAttrs: false
})

const props = defineProps<SheetContentProps>()

const emits = defineEmits<DialogContentEmits>()

const delegatedProps = reactiveOmit(props, 'class', 'overlayClass', 'side')

const forwarded = useForwardPropsEmits(delegatedProps, emits)

function preventOutsideDismiss(event: CustomEvent<{ originalEvent?: Event }>) {
	const originalEvent = event.detail?.originalEvent
	const rawTarget = originalEvent?.target ?? event.target
	const target =
		rawTarget instanceof Element
			? rawTarget
			: rawTarget instanceof Node
				? rawTarget.parentElement
				: null
	if (
		target?.closest(
			'.select-dropdown-teleported, [data-reka-popper-content-wrapper], [data-sonner-toaster], [data-sonner-toast]'
		)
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
					'fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
					props.overlayClass
				)
			"
		/>
		<DialogContent
			:class="cn(sheetVariants({ side }), props.class)"
			v-bind="{ ...forwarded, ...$attrs }"
			@pointer-down-outside="preventOutsideDismiss"
			@interact-outside="preventOutsideDismiss"
			@focus-outside="preventOutsideDismiss"
		>
			<slot />

			<DialogClose
				class="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-secondary"
			>
				<Icon name="close" size="16px" class="text-muted-foreground" />
				<span class="sr-only">Close</span>
			</DialogClose>
		</DialogContent>
	</DialogPortal>
</template>
