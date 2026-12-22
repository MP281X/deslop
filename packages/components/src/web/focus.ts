import {String, Number, Array, Function, MutableRef, Option, Predicate, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {HtmlSubscription} from 'effect/ui/html'
import {ListNavigation} from 'effect/ui/kit'

import {observeByFrame, watch} from './layout.ts'
import {DESTRUCTIVE} from './menu.ts'

// What the arrows walk: the menu's items.
const MENU_STOPS = '[data-menu-item]:not(:disabled)'
// How long focus waits for a target an answer disabled, such as the next request's Approve: past this the user has moved on, and focus never jumps late.
const ENABLE_WAIT_MS = 2000
// A table's row.
const ROW_ITEM = '[role="listitem"]'
// The link of the row whose item the detail shows.
const OPEN_ROW = '[data-row-link][aria-current="true"]'

// The focused item's index, or -1, and the index an arrow key moves focus to from it.
function arrowed(key: string, items: readonly HTMLElement[], orientation: ListNavigation.Orientation) {
	const at = pipe(
		items,
		Array.findFirstIndex(item => item === document.activeElement),
		Option.getOrElse(Function.constant(-1))
	)
	return {at, next: ListNavigation.target(key, {at, last: Number.decrement(items.length), orientation})}
}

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

type FocusedField = {field: HTMLInputElement; form: HTMLFormElement}

// Focus a control after an action, never a destructive one. A button disabled while an answer lands, such as the next request's Approve, takes focus once it is enabled again, if that comes within a moment and the user hasn't moved on.
export function focusStop(target: HTMLElement) {
	if (target.matches(DESTRUCTIVE)) return
	if (target instanceof HTMLButtonElement && target.disabled) {
		// The watch ends once the button is enabled, on a time limit, or as soon as focus lands anywhere, so a button that stays disabled leaves nothing behind.
		const limit = AbortSignal.timeout(ENABLE_WAIT_MS)
		const enabled = new MutationObserver(() => {
			if (target.isConnected && target.disabled) return
			enabled.disconnect()
			if (
				target.isConnected &&
				(Predicate.isNull(target.ownerDocument.activeElement) ||
					target.ownerDocument.activeElement === target.ownerDocument.body)
			) {
				focusStop(target)
			}
		})
		limit.addEventListener(
			'abort',
			() => {
				enabled.disconnect()
			},
			{once: true}
		)
		target.ownerDocument.addEventListener(
			'focusin',
			() => {
				enabled.disconnect()
			},
			{once: true, signal: limit}
		)
		enabled.observe(target, {attributeFilter: ['disabled']})
		return
	}
	target.focus({preventScroll: true})
	target.scrollIntoView({block: 'nearest', inline: 'nearest'})
}

// Where focus goes once a row's own control, or a dialog it opened, takes the row away: the row itself while it stays; for the open row, the row the app opens in its place, so focus and the open row agree; else the row now standing where it stood, else the one above it. Read the rows when the control is pressed; resolve after the answer redraws them.
export function rowAfter(row: Element) {
	const pane = row.closest('[data-pane]')
	const rows = Array.fromIterable(pane?.querySelectorAll(ROW_ITEM) ?? [])
	const open = Predicate.isNotNull(row.querySelector(OPEN_ROW))
	const at = pipe(
		rows,
		Array.findFirstIndex(found => found === row),
		Option.getOrElse(Function.constant(0))
	)
	const around = pipe(rows, Array.take(at), Array.reverse, Array.prependAll(Array.drop(rows, Number.increment(at))))
	return () =>
		pipe(
			row.isConnected || !open ? Option.none() : Option.fromNullishOr(pane?.querySelector<HTMLElement>(OPEN_ROW)),
			Option.filter(found => found.checkVisibility()),
			Option.orElse(() =>
				// The row itself while it can hold focus, else the nearest after it, then before it: its link, else its first button that doesn't destroy, such as the next request's Approve once one is answered, never its Deny. Its buttons can still be disabled while the answer lands: the focus waits for them.
				Array.findFirst(row.isConnected ? [row, ...around] : around, found =>
					found.isConnected && found.checkVisibility()
						? Option.fromNullishOr(
								found.querySelector<HTMLElement>('[data-row-link]') ??
									found.querySelector<HTMLElement>(`button:not(${DESTRUCTIVE})`)
							)
						: Option.none()
				)
			)
		)
}

// What a dialog's opener stands among, read as the dialog opens: the columns around it and the row it acts on, which the answer can take away before the dialog closes.
function opened(opener: HTMLElement) {
	const columns = opener.closest('[data-pane]')?.parentElement
	const acted = opener.closest(ROW_ITEM) ?? columns?.querySelector('a[aria-current="true"]')?.closest(ROW_ITEM)
	return {
		next: Predicate.isNullish(acted) ? Function.constant(Option.none<HTMLElement>()) : rowAfter(acted),
		opener,
		panes: Array.fromIterable(columns?.querySelectorAll<HTMLElement>(':scope > [data-pane]') ?? [])
	}
}

// On a dialog: capture its opener before the browser moves focus into it, and on its answer give focus back, or to the row in the opener's place.
export const RestoreSheetFocus = Mount.makeStream('RestoreDesignSheetFocus', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		// What opened each dialog and what it stood among, such as a row a delete removes at once.
		const openers = new WeakMap<
			HTMLDialogElement,
			{
				readonly next: () => Option.Option<HTMLElement>
				readonly opener: HTMLElement
				readonly panes: readonly HTMLElement[]
			}
		>()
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
					onSome: element => openers.set(dialog, opened(element))
				})
				return
			}
			const asked = openers.get(dialog)
			openers.delete(dialog)
			if (Predicate.isUndefined(asked)) return
			requestAnimationFrame(() => {
				// Focus left on the closed dialog's own button is as lost as focus on the page.
				if (document.activeElement !== document.body && !dialog.contains(document.activeElement)) return
				// A destructive opener, such as Remove, gives way to its row: Enter there opens the row, never the act again.
				if (asked.opener.isConnected && !asked.opener.matches(DESTRUCTIVE)) {
					return asked.opener.focus({preventScroll: true})
				}
				// Focus stays in the column still showing: on the row that took the acted row's place, else its open row, else its first row, else its title.
				const following = Option.getOrUndefined(asked.next())
				if (Predicate.isNotUndefined(following)) return focusStop(following)
				for (const pane of asked.panes) {
					if (pane.checkVisibility()) {
						Option.map(
							Option.fromNullishOr(
								pane.querySelector<HTMLElement>('a[aria-current="true"]') ??
									pane.querySelector<HTMLElement>(`[data-scroll] :is(a[href], button:enabled):not(${DESTRUCTIVE})`) ??
									pane.querySelector<HTMLElement>('header > h1[tabindex]')
							),
							focusStop
						)
						return
					}
				}
			})
		}
		// The field that last had focus is the page's, outside the dialog.
		const page = node.ownerDocument
		node.addEventListener('beforetoggle', beforeToggle, true)
		page.addEventListener('focusin', rememberField)
		return () => {
			node.removeEventListener('beforetoggle', beforeToggle, true)
			page.removeEventListener('focusin', rememberField)
		}
	})
)

// One Tab stop per list. The arrow keys move between row links, across a table's groups, and leave each separate action in the Tab order.
export const RoveRows = Mount.makeStream('RoveSplitRows', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		function items() {
			return Array.fromIterable(node.querySelectorAll<HTMLElement>(':scope > [role="listitem"] [data-row-link]'))
		}
		function settle() {
			const all = items()
			// The focused item, else the chosen one, else the first.
			const stop = Option.firstSomeOf([
				Array.findFirst(all, item => item === document.activeElement),
				Array.findFirst(all, item => item.matches('[aria-current]:not([aria-current="false"])')),
				Array.head(all)
			])
			for (const item of all) {
				const tabIndex = Option.contains(stop, item) ? 0 : -1
				if (item.tabIndex !== tabIndex) item.tabIndex = tabIndex
			}
		}
		function onKeyDown(event: KeyboardEvent) {
			// A table's groups are one run for the arrows: a key at a group's edge moves into the next group, never round its own.
			const table = node.closest('[data-table]')
			const all = Predicate.isNull(table)
				? items()
				: Array.filter(
						Array.fromIterable(
							table.querySelectorAll<HTMLElement>('[role="list"] > [role="listitem"] [data-row-link]')
						),
						item => item.checkVisibility()
					)
			const move = arrowed(event.key, all, 'vertical')
			if (move.at < 0 || Predicate.isUndefined(move.next) || move.next < 0 || move.next === move.at) return
			event.preventDefault()
			all[move.next]?.focus()
			settle()
		}
		const observer = observeByFrame(settle)
		observer.observe(node, {attributeFilter: ['aria-current', 'aria-pressed'], childList: true, subtree: true})
		node.addEventListener('keydown', onKeyDown)
		node.addEventListener('focusin', settle)
		settle()
		return () => {
			observer.disconnect()
			node.removeEventListener('keydown', onKeyDown)
			node.removeEventListener('focusin', settle)
		}
	})
)
