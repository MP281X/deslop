import {Component, Mount} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Queue, Stream, pipe} from 'effect'

import {resized} from '#src/shared/model.ts'

export const WatchLayout = Mount.makeStream('WatchDesignLayout', {args: {}}, (node: unknown) =>
	Stream.callback<ReturnType<typeof resized>>(out =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('The design layout mount needs an HTML element')
				const observer = new ResizeObserver(() => {
					const bounds = node.getBoundingClientRect()
					Queue.offerUnsafe(out, resized({height: bounds.height, width: bounds.width}))
				})
				observer.observe(node)
				return observer
			}),
			observer => Effect.sync(() => observer.disconnect())
		)
	)
)

// Takes focus when its element appears.
export const FocusNode = Mount.make('FocusDesignNode', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) node.focus()
		return Component.noop
	})
)

// The item a key moves to, among `last + 1` items from the focused one at `at`.
function itemAfter(key: string, at: number, last: number) {
	if (key === 'ArrowDown') return Boolean.match(at >= last, {onFalse: () => at + 1, onTrue: Function.constant(0)})
	if (key === 'ArrowUp') return Boolean.match(at <= 0, {onFalse: () => at - 1, onTrue: Function.constant(last)})
	if (key === 'Home') return 0
	if (key === 'End') return last
	return undefined
}

// A row's menu: the arrow keys, Home and End move between its items, and closing it returns focus to its row.
export const NavigateMenu = Mount.makeStream('NavigateDesignMenu', {args: {}}, (node: HTMLElement) =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(
			Effect.sync(() => {
				function onKeyDown(event: KeyboardEvent) {
					const items = Array.fromIterable(node.querySelectorAll<HTMLElement>('.design-menu-item:not(:disabled)'))
					const next = itemAfter(
						event.key,
						pipe(
							items,
							Array.findFirstIndex(item => item === document.activeElement),
							Option.getOrElse(Function.constant(-1))
						),
						items.length - 1
					)
					if (next === undefined) return
					event.preventDefault()
					items[next]?.focus()
				}
				function onToggle(event: ToggleEvent) {
					if (event.newState !== 'closed' || !(node.previousElementSibling instanceof HTMLElement)) return
					if (document.activeElement === document.body || node.contains(document.activeElement)) {
						node.previousElementSibling.focus()
					}
				}
				node.addEventListener('keydown', onKeyDown)
				node.addEventListener('toggle', onToggle)
				return {onKeyDown, onToggle}
			}),
			handlers =>
				Effect.sync(() => {
					node.removeEventListener('keydown', handlers.onKeyDown)
					node.removeEventListener('toggle', handlers.onToggle)
				})
		)
	)
)
