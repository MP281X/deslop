import {Array, Effect, HashSet, Option, String, Tuple, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

export const ROW_OPEN = 'design-open'
// A control that destroys or declines, a danger button, icon button or menu item: focus never lands on one after an action, so a following Enter can't delete or deny.
export const DESTRUCTIVE = ':is([data-variant="danger"], [data-danger])'

export const PRESSES = ['mousedown', 'click'] as const

// A press which only closed a menu or came twice: held at its start, so nothing under it takes focus, and at its end, so nothing runs. Enter's click, which no pointer made, still counts.
export function swallow(event: MouseEvent) {
	if (event.detail === 0) return
	event.preventDefault()
	event.stopPropagation()
}

// Letters that already walk or jump in every app.
const TAKEN = HashSet.make('G', 'J', 'K')
export const DELETE_KEY = 'Delete'

// A pressed key as a menu names it: its letter in capitals, and either delete key as one.
export function menuKeyOf(key: string) {
	return key === 'Backspace'
		? DELETE_KEY
		: pipe(
				key,
				Option.liftPredicate(found => found.length === 1),
				Option.match({onNone: () => key, onSome: String.toUpperCase})
			)
}

// The key of each item of a row's menu, in their order: the first letter of its words no item before it took, as O opens and C copies, and the delete key for the first that destroys. Another that destroys has none.
export function menuKeys(items: readonly {readonly destructive: boolean; readonly label: string}[]) {
	return Array.mapAccum(items, TAKEN, (taken, item) => {
		const key = item.destructive
			? Option.liftPredicate(DELETE_KEY, found => !HashSet.has(taken, found))
			: pipe(
					String.toUpperCase(item.label),
					String.split(''),
					Array.findFirst(letter => Option.isSome(String.match(letter, /[A-Z]/u)) && !HashSet.has(taken, letter))
				)
		return Tuple.make(Option.match(key, {onNone: () => taken, onSome: found => HashSet.add(taken, found)}), key)
	})[1]
}

// A link row opens in place on a plain click, through its select; a modified or middle click and the browser's own menu keep the link's.
const OpenRowLink = Mount.make('OpenDesignRowLink', {}, (link: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				function open(event: MouseEvent) {
					// Folded, a Back that `follows` its address leads there at once; hidden beside its list, Escape presses it for the app's own step.
					if (link.hasAttribute('data-follows') && link.checkVisibility()) return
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
