import {String, Number, Array, Function, MutableRef, Option, Predicate, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {HtmlSubscription} from 'effect/ui/html'
import {ListNavigation} from 'effect/ui/kit'

import {watch} from './layout.ts'

// What the arrows walk: the menu's items.
const MENU_STOPS = '[data-menu-item]:not(:disabled)'

// The focused item's index, or -1, and the index an arrow key moves focus to from it.
function arrowed(key: string, items: readonly HTMLElement[], orientation: ListNavigation.Orientation) {
	const at = pipe(
		items,
		Array.findFirstIndex(item => item === document.activeElement),
		Option.getOrElse(Function.constant(-1))
	)
	return {at, next: ListNavigation.target(key, {at, last: Number.decrement(items.length), orientation})}
}

function menuReturn(menu: HTMLElement) {
	const origin = menu.parentElement?.querySelector<HTMLElement>('[data-menu-origin]')
	if (Predicate.isNotNullish(origin)) return origin
	if (menu.previousElementSibling instanceof HTMLElement) return menu.previousElementSibling
	return undefined
}

// Native auto popovers own Escape and light dismissal, and an open menu holds the page as a modal so its shortcuts wait.
export const NavigateMenu = Mount.makeStream(
	'NavigateDesignMenu',
	{args: {}, beforeCommit: true},
	(node: HTMLElement) =>
		watch<never>(() => {
			const returnTo = MutableRef.make(Option.none<HTMLElement>())
			const release = MutableRef.make(Function.constVoid)
			function unhold() {
				MutableRef.get(release)()
				MutableRef.set(release, Function.constVoid)
			}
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
				// Arrows wrap at either end; an empty menu has no target and keeps the key.
				const move = arrowed(event.key, items, 'vertical')
				if (Predicate.isUndefined(move.next) || move.next < 0) return
				event.preventDefault()
				items[move.next]?.focus()
			}
			function onClick(event: MouseEvent) {
				if (!(
					event.target instanceof Element &&
					node.contains(event.target) &&
					Predicate.isNotNull(event.target.closest(MENU_STOPS))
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
					unhold()
					return
				}
				unhold()
				MutableRef.set(release, HtmlSubscription.holdModal(node))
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
				unhold()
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
			if (field instanceof HTMLInputElement && Predicate.isNotNull(field.form) && !String.isEmpty(field.name)) {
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
						Option.match(Option.fromNullishOr(element.closest<HTMLElement>('[data-menu]')), {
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
			if (Predicate.isUndefined(opener)) return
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

// One Tab stop for a group of choices or rows: the chosen one, else the first. The arrows walk the rest, and a group drawn again keeps a single stop.
function rove(name: string, stops: string, current: string, orientation: ListNavigation.Orientation) {
	return Mount.makeStream(name, {args: {}}, (node: HTMLElement) =>
		watch<never>(() => {
			function items() {
				return Array.fromIterable(node.querySelectorAll<HTMLElement>(stops))
			}
			function settle() {
				const all = items()
				// The focused item, else the chosen one, else the first.
				const stop = Option.firstSomeOf([
					Array.findFirst(all, item => item === document.activeElement),
					Array.findFirst(all, item => item.matches(current)),
					Array.head(all)
				])
				for (const item of all) {
					const tabIndex = Option.contains(stop, item) ? 0 : -1
					if (item.tabIndex !== tabIndex) item.tabIndex = tabIndex
				}
			}
			function onKeyDown(event: KeyboardEvent) {
				const all = items()
				const move = arrowed(event.key, all, orientation)
				if (move.at < 0 || Predicate.isUndefined(move.next) || move.next < 0 || move.next === move.at) return
				event.preventDefault()
				all[move.next]?.focus()
				settle()
			}
			const frame = MutableRef.make(Option.none<number>())
			const observer = new MutationObserver(() => {
				if (Option.isSome(MutableRef.get(frame))) return
				MutableRef.set(
					frame,
					Option.some(
						requestAnimationFrame(() => {
							MutableRef.set(frame, Option.none())
							settle()
						})
					)
				)
			})
			observer.observe(node, {attributeFilter: ['aria-current', 'aria-pressed'], childList: true, subtree: true})
			node.addEventListener('keydown', onKeyDown)
			node.addEventListener('focusin', settle)
			settle()
			return () => {
				Option.match(MutableRef.get(frame), {
					onNone: Function.constVoid,
					onSome: pending => cancelAnimationFrame(pending)
				})
				observer.disconnect()
				node.removeEventListener('keydown', onKeyDown)
				node.removeEventListener('focusin', settle)
			}
		})
	)
}

export const RoveSegments = rove('RoveSplitSegments', ':scope > button', '[aria-pressed="true"]', 'horizontal')
// Each row's own link or button, such as an operation's link or a group's toggle; a row's action button keeps its own Tab stop, and a row with nothing to open has none. A list nested in a row, such as an open group's, roves on its own.
export const RoveRows = rove(
	'RoveSplitRows',
	':scope > [role="listitem"] > :is(a[href], button):not(.split-button)',
	'[aria-current]:not([aria-current="false"])',
	'vertical'
)
