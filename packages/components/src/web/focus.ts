import {Array, Effect, Function, MutableRef, Option, Predicate, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {watch} from './layout.ts'

// What the arrows walk: the menu's items and the filters a folded hard header carries into its … menu.
const MENU_STOPS = '.design-menu-item:not(:disabled), .design-hard-filters :is(button, select):not(:disabled)'

// Takes focus when its element appears.
export const FocusNode = Mount.make('FocusDesignNode', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) node.focus()
		return Component.noop
	})
)

export function focusedIndex(key: string, at: number, last: number, options: {vertical: boolean}) {
	if (key === 'Home') return 0
	if (key === 'End') return last
	if ((options.vertical && key === 'ArrowDown') || (!options.vertical && key === 'ArrowRight')) {
		if (at >= last) return 0
		return at + 1
	}
	if ((options.vertical && key === 'ArrowUp') || (!options.vertical && key === 'ArrowLeft')) {
		if (at <= 0) return last
		return at - 1
	}
	return undefined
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
		watch<never>(() => {
			const returnTo = MutableRef.make(Option.none<HTMLElement>())
			function trigger() {
				return Option.orElse(MutableRef.get(returnTo), () => Option.fromUndefinedOr(menuReturn(node)))
			}
			function onKeyDown(event: KeyboardEvent) {
				// Tab leaves the menu closed, continuing from its trigger.
				if (event.key === 'Tab') {
					const opener = trigger()
					node.hidePopover()
					Option.map(opener, element => element.focus({preventScroll: true}))
					return
				}
				const items = Array.fromIterable(node.querySelectorAll<HTMLElement>(MENU_STOPS))
				const at = pipe(
					items,
					Array.findFirstIndex(item => item === document.activeElement),
					Option.getOrElse(Function.constant(-1))
				)
				const last = items.length - 1
				const next = focusedIndex(event.key, at, last, {vertical: true})
				if (next === undefined) return
				event.preventDefault()
				items[next]?.focus()
			}
			function onClick(event: MouseEvent) {
				if (!(
					event.target instanceof Element &&
					node.contains(event.target) &&
					event.target.closest('.design-menu-item:not(:disabled)') !== null
				)) {
					return
				}
				const opener = trigger()
				node.hidePopover()
				Option.map(opener, element => element.focus({preventScroll: true}))
			}
			function onBeforeToggle(event: ToggleEvent) {
				if (event.newState !== 'open') {
					removeEventListener('click', onClick, true)
					return
				}
				// Handle activation before the host's document listener can disable the chosen item.
				addEventListener('click', onClick, true)
				const active: Document['activeElement'] = document.activeElement
				if (active instanceof HTMLElement && node.parentElement?.contains(active) === true && !node.contains(active)) {
					MutableRef.set(returnTo, Option.some(active))
					active.setAttribute('data-menu-origin', '')
					return
				}
				const anchor = Option.fromUndefinedOr(menuReturn(node))
				MutableRef.set(returnTo, anchor)
				Option.map(anchor, element => element.setAttribute('data-menu-origin', ''))
			}
			function onToggle(event: ToggleEvent) {
				if (event.newState === 'open') {
					node.querySelector<HTMLElement>(MENU_STOPS)?.focus()
					return
				}
				const anchor = MutableRef.get(returnTo)
				Option.map(anchor, element => element.removeAttribute('data-menu-origin'))
				if (document.activeElement === document.body || node.contains(document.activeElement)) {
					Option.map(anchor, element => element.focus({preventScroll: true}))
				}
			}
			node.addEventListener('keydown', onKeyDown)
			node.addEventListener('beforetoggle', onBeforeToggle)
			node.addEventListener('toggle', onToggle)
			return () => {
				node.removeEventListener('keydown', onKeyDown)
				node.removeEventListener('beforetoggle', onBeforeToggle)
				node.removeEventListener('toggle', onToggle)
				removeEventListener('click', onClick, true)
				Option.map(MutableRef.get(returnTo), element => element.removeAttribute('data-menu-origin'))
			}
		})
)

type FocusedField = {field: HTMLInputElement; form: HTMLFormElement}

// Capture the opener before the browser closes its popover and moves focus into the dialog.
export const RestoreSheetFocus = Mount.makeStream('RestoreDesignSheetFocus', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		const openers = new WeakMap<HTMLDialogElement, HTMLElement>()
		const focusedField = MutableRef.make(Option.none<FocusedField>())
		function rememberField(event: FocusEvent) {
			const field: Event['target'] = event.target
			if (field instanceof HTMLInputElement && field.form !== null && field.name !== '') {
				MutableRef.set(focusedField, Option.some({field, form: field.form}))
			} else {
				MutableRef.set(focusedField, Option.none())
			}
		}
		function beforeToggle(event: ToggleEvent) {
			const dialog: Event['target'] = event.target
			if (!(dialog instanceof HTMLDialogElement)) return
			if (event.newState === 'open') {
				const active = Option.fromNullishOr(node.ownerDocument.activeElement)
				// With focus on the page, the field that last had it stands in once the form has replaced it.
				const replacement = pipe(
					MutableRef.get(focusedField),
					Option.filter(last => !last.field.isConnected && last.form.isConnected),
					Option.map(last => last.form.elements.namedItem(last.field.name)),
					Option.filter((field): field is HTMLElement => field instanceof HTMLElement)
				)
				const focused = pipe(
					active,
					Option.filter((element): element is HTMLElement => element instanceof HTMLElement),
					Option.flatMap(element =>
						Option.match(Option.fromNullishOr(element.closest<HTMLElement>('.design-menu')), {
							onNone: () => Option.some(element),
							onSome: menu => Option.fromUndefinedOr(menuReturn(menu))
						})
					)
				)
				Option.match(Option.exists(active, element => element === node.ownerDocument.body) ? replacement : focused, {
					onNone: Function.constVoid,
					onSome: element => openers.set(dialog, element)
				})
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
		return () => {
			node.removeEventListener('beforetoggle', beforeToggle, true)
			node.removeEventListener('focusin', rememberField)
		}
	})
)
