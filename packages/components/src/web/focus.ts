import {Array, Function, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {HtmlSubscription} from 'effect/ui/html'
import {ListNavigation} from 'effect/ui/kit'

import {watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// What the arrows walk: the menu's items.
const MENU_STOPS = '[data-menu-item]:not(:disabled)'

// A menu's items as drawn: one the screen hides, such as the shortcuts with no pointer to hover, takes no focus.
function stopsOf(menu: HTMLElement) {
	return Array.filter(Array.fromIterable(menu.querySelectorAll<HTMLElement>(MENU_STOPS)), item =>
		item.checkVisibility()
	)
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
				const items = stopsOf(node)
				// Arrows wrap at either end; an empty menu has no target and keeps the key.
				const next = ListNavigation.target(event.key, {
					at: pipe(
						items,
						Array.findFirstIndex(item => item === document.activeElement),
						Option.getOrElse(Function.constant(-1))
					),
					last: Number.decrement(items.length),
					orientation: 'vertical'
				})
				if (Predicate.isUndefined(next) || next < 0) return
				event.preventDefault()
				items[next]?.focus()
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
				// A menu of choices opens on the one checked, such as the range shown; others on their first item.
				if (event.newState === 'open') {
					const items = stopsOf(node)
					pipe(
						items,
						Array.findFirst(item => item.matches('[aria-pressed="true"]')),
						Option.orElse(() => Array.head(items)),
						Option.map(item => item.focus())
					)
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

// Focus a control and bring it into view, never one that destroys.
export function focusStop(target: HTMLElement) {
	if (target.matches(DESTRUCTIVE)) return
	target.focus({preventScroll: true})
	target.scrollIntoView({block: 'nearest', inline: 'nearest'})
}

// What opened a dialog and the page it is on, read before the browser moves focus into it; an item of a menu stands for the menu's button.
function openedBy() {
	return pipe(
		Option.fromNullishOr(document.activeElement),
		Option.filter((element): element is HTMLElement => element instanceof HTMLElement && element !== document.body),
		Option.map(element =>
			pipe(
				Option.fromNullishOr(element.closest<HTMLElement>('[data-menu]')),
				Option.flatMapNullishOr(menuReturn),
				Option.getOrElse(() => element)
			)
		),
		Option.map(opener => ({opener, page: opener.closest('[data-pane]') ?? document.documentElement}))
	)
}

// On a dialog: its answer gives focus back to what opened it, or to the page's first control where the answer took the opener away.
export const RestoreSheetFocus = Mount.makeStream('RestoreDesignSheetFocus', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		const asked = MutableRef.make(openedBy())
		function beforeToggle(event: ToggleEvent) {
			if (event.newState === 'open') {
				MutableRef.set(asked, openedBy())
				return
			}
			requestAnimationFrame(() => {
				// Focus left on the closed dialog's own button is as lost as focus on the page.
				if (document.activeElement !== document.body && !node.contains(document.activeElement)) return
				for (const from of Option.toArray(MutableRef.get(asked))) {
					Option.map(
						from.opener.isConnected && !from.opener.matches(DESTRUCTIVE)
							? Option.some(from.opener)
							: Option.fromNullishOr(
									from.page.querySelector<HTMLElement>(`[data-scroll] :is(a[href], button:enabled):not(${DESTRUCTIVE})`)
								),
						focusStop
					)
				}
			})
		}
		node.addEventListener('beforetoggle', beforeToggle)
		return () => node.removeEventListener('beforetoggle', beforeToggle)
	})
)
