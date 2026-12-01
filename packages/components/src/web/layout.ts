import {Component, Mount} from '@effect/ui'

import {Array, Boolean, Effect, Function, MutableRef, Option, Predicate, Queue, Stream, pipe} from 'effect'

import type {Absent} from '#src/shared/model.ts'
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

function menuItem(menu: HTMLElement, target: MouseEvent['target']) {
	return (
		target instanceof Element && menu.contains(target) && target.closest('.design-menu-item:not(:disabled)') !== null
	)
}

function menuReturn(menu: HTMLElement) {
	const origin = menu.parentElement?.querySelector<HTMLElement>('[data-menu-origin]')
	if (Predicate.isNotNullish(origin)) return origin
	if (menu.previousElementSibling instanceof HTMLElement) return menu.previousElementSibling
	return undefined
}

// Native auto popovers still own Escape and light dismissal; the menu owns focus and item navigation.
export const NavigateMenu = Mount.makeStream(
	'NavigateDesignMenu',
	{args: {}, beforeCommit: true},
	(node: HTMLElement) =>
		Stream.callback<never>(() =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const returnTo = MutableRef.make<HTMLElement | Absent>(undefined)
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
					function onClick(event: MouseEvent) {
						if (!menuItem(node, event.target)) return
						const trigger = MutableRef.get(returnTo) ?? menuReturn(node)
						node.hidePopover()
						trigger?.focus({preventScroll: true})
					}
					function onBeforeToggle(event: ToggleEvent) {
						if (event.newState !== 'open') {
							removeEventListener('click', onClick, true)
							return
						}
						// Handle activation before the host's document listener can disable the chosen item.
						addEventListener('click', onClick, true)
						const active: Document['activeElement'] = document.activeElement
						if (
							active instanceof HTMLElement &&
							node.parentElement?.contains(active) === true &&
							!node.contains(active)
						) {
							MutableRef.set(returnTo, active)
							active.setAttribute('data-menu-origin', '')
							return
						}
						const anchor = menuReturn(node)
						MutableRef.set(returnTo, anchor)
						anchor?.setAttribute('data-menu-origin', '')
					}
					function onToggle(event: ToggleEvent) {
						if (event.newState === 'open') {
							node.querySelector<HTMLElement>('.design-menu-item:not(:disabled)')?.focus()
							return
						}
						const anchor = MutableRef.get(returnTo)
						anchor?.removeAttribute('data-menu-origin')
						if (document.activeElement === document.body || node.contains(document.activeElement)) {
							anchor?.focus({preventScroll: true})
						}
					}
					node.addEventListener('keydown', onKeyDown)
					node.addEventListener('beforetoggle', onBeforeToggle)
					node.addEventListener('toggle', onToggle)
					return {onBeforeToggle, onClick, onKeyDown, onToggle, returnTo}
				}),
				handlers =>
					Effect.sync(() => {
						node.removeEventListener('keydown', handlers.onKeyDown)
						node.removeEventListener('beforetoggle', handlers.onBeforeToggle)
						node.removeEventListener('toggle', handlers.onToggle)
						removeEventListener('click', handlers.onClick, true)
						MutableRef.get(handlers.returnTo)?.removeAttribute('data-menu-origin')
					})
			)
		)
)

type FocusedField = {field: HTMLInputElement; form: HTMLFormElement}

function sheetOpener(active: Document['activeElement'], last: FocusedField | Absent) {
	if (active === document.body && last !== undefined && !last.field.isConnected && last.form.isConnected) {
		const replacement = last.form.elements.namedItem(last.field.name)
		if (replacement instanceof HTMLElement) return replacement
	}
	if (!(active instanceof HTMLElement) || active === document.body) return undefined
	return Option.match(Option.fromNullishOr(active.closest<HTMLElement>('.design-menu')), {
		onNone: () => active,
		onSome: menuReturn
	})
}

// Capture the opener before the browser closes its popover and moves focus into the dialog.
export const RestoreSheetFocus = Mount.makeStream('RestoreDesignSheetFocus', {args: {}}, (node: HTMLElement) =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const openers = new WeakMap<HTMLDialogElement, HTMLElement>()
				const focusedField = MutableRef.make<FocusedField | Absent>(undefined)
				function rememberField(event: FocusEvent) {
					const field: Event['target'] = event.target
					if (field instanceof HTMLInputElement && field.form !== null && field.name !== '') {
						MutableRef.set(focusedField, {field, form: field.form})
					} else {
						MutableRef.set(focusedField, undefined)
					}
				}
				function beforeToggle(event: ToggleEvent) {
					const dialog: Event['target'] = event.target
					if (!(dialog instanceof HTMLDialogElement)) return
					if (event.newState === 'open') {
						const opener = sheetOpener(document.activeElement, MutableRef.get(focusedField))
						if (opener !== undefined) openers.set(dialog, opener)
						return
					}
					const opener = openers.get(dialog)
					openers.delete(dialog)
					if (opener === undefined) return
					requestAnimationFrame(() => {
						if (opener.isConnected && document.activeElement === document.body) {
							opener.focus({preventScroll: true})
						}
					})
				}
				node.addEventListener('beforetoggle', beforeToggle, true)
				node.addEventListener('focusin', rememberField)
				return {beforeToggle, rememberField}
			}),
			handlers =>
				Effect.sync(() => {
					node.removeEventListener('beforetoggle', handlers.beforeToggle, true)
					node.removeEventListener('focusin', handlers.rememberField)
				})
		)
	)
)
