import {Effect, Option} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

export const ROW_OPEN = 'design-open'
// What Escape tells a page marked `data-leaves`, which holds one opened in place: go back to where it opens by itself.
export const LEAVE = 'design-leave'
// A control that destroys or declines, a danger button, icon button or menu item: focus never lands on one after an action, so a following Enter can't delete or deny.
export const DESTRUCTIVE = ':is([data-variant="danger"], [data-danger])'

export const PRESSES = ['mousedown', 'click'] as const

// A press which only closed a menu or came twice: held at its start, so nothing under it takes focus, and at its end, so nothing runs. Enter's click, which no pointer made, still counts.
export function swallow(event: MouseEvent) {
	if (event.detail === 0) return
	event.preventDefault()
	event.stopPropagation()
}

// A link row opens in place on a plain click, through its select; a modified or middle click and the browser's own menu keep the link's.
const OpenRowLink = Mount.make('OpenDesignRowLink', {}, (link: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				function open(event: MouseEvent) {
					if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
					event.preventDefault()
					// The second click of a double one was meant for what the first closed over it, or opened from it.
					if (event.detail > 1) return
					link.dispatchEvent(new CustomEvent(ROW_OPEN))
				}
				link.addEventListener('click', open)
				return () => link.removeEventListener('click', open)
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// A link that opens its place through a select on a plain click.
export function RowLink<M>(h: Html.H<M>, href: Option.Option<string>) {
	return h.a.attr('href', Option.getOrUndefined(href)).onMount(OpenRowLink({}))
}
