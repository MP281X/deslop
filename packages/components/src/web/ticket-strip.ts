import './system.css'

import {Effect, Function, MutableRef} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'

import type {Press} from '#src/shared/model.ts'

function reveal(event: FocusEvent) {
	if (event.target instanceof HTMLButtonElement) {
		event.target.scrollIntoView({behavior: 'instant', block: 'nearest', inline: 'nearest'})
	}
}

// A wider pane can temporarily fit the entire strip. Remember where the user
// left it even while the browser clamps scrollLeft to zero.
const TicketPlace = Mount.make('TicketPlace', {}, (strip: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const fraction = MutableRef.make(0)
				const width = MutableRef.make(strip.clientWidth)
				function remember() {
					const overflow = strip.scrollWidth - strip.clientWidth
					if (strip.clientWidth === MutableRef.get(width) && overflow > 0) {
						MutableRef.set(fraction, strip.scrollLeft / overflow)
					}
				}
				const resized = new ResizeObserver(() => {
					MutableRef.set(width, strip.clientWidth)
					strip.scrollTo({
						behavior: 'instant',
						left: MutableRef.get(fraction) * (strip.scrollWidth - strip.clientWidth)
					})
				})
				resized.observe(strip)
				strip.addEventListener('focusin', reveal)
				strip.addEventListener('scroll', remember, {passive: true})
				return () => {
					resized.disconnect()
					strip.removeEventListener('focusin', reveal)
					strip.removeEventListener('scroll', remember)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

export function TicketStrip<M>(h: Html.H<M>) {
	return h.div.class('ui-ticket-strip').onMount(TicketPlace({}))
}

export function TicketOpen<M>(h: Html.H<M>, label: string, options: {readonly code: boolean}) {
	return h.button
		.class(options.code ? 'ui-ticket-code' : 'ui-ticket-card')
		.attrs({'aria-haspopup': 'dialog', 'aria-label': label, type: 'button'})
}

export function TicketViewer<M>(h: Html.H<M>, label: string, dismiss: Press) {
	return dismiss(
		h.dialog.modal(true).attr('aria-label', label).on('cancel', Function.constUndefined, {preventDefault: 'always'}),
		'cancel'
	)
		.class('ui-ticket-viewer')
		.children(dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click'))
}
