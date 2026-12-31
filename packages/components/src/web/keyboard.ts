import {
	Array,
	Effect,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	String,
	pipe
} from 'effect'

import {focusStop} from './focus.ts'
import {hasModifier, isCovered, isPlainClick, resumeRow, scrollerOf, tileToward, turnPage, wallEnd} from './layout.ts'
import {LEAVE, PRESSES, swallow} from './menu.ts'

const ROW = '[data-row-link]'
// A row of a wall: a tile's picture, or a box of squares.
const BESIDE = '[data-tile] *, [data-beside]'
// How far a key steps down a list.
const STEPS: Readonly<Record<string, number>> = {ArrowDown: 1, ArrowUp: -1, j: 1, k: -1}

function first(selector: string) {
	return Option.fromNullishOr(document.querySelector<HTMLElement>(selector))
}

// A key in a text field or an IME composition belongs to the field.
function typing(event: KeyboardEvent) {
	return (
		event.key === 'Process' ||
		Option.exists(
			Array.head(event.composedPath()),
			target =>
				target instanceof Element &&
				target.matches(
					'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])'
				)
		)
	)
}

function rowsInSight() {
	// A list under an open item keeps its place unseen.
	return Array.filter(document.querySelector('[data-pane]')?.querySelectorAll<HTMLElement>(ROW) ?? [], row =>
		row.checkVisibility({visibilityProperty: true})
	)
}

// Start at the open row or the first one, resuming in view after a scroll.
function homeRow(rows = rowsInSight()) {
	return pipe(
		rows,
		Array.findFirstIndex(row => row.matches('[aria-current="true"]')),
		Option.getOrElse(Function.constant(0)),
		index =>
			Array.get(
				rows,
				Option.getOrElse(resumeRow(rows, index), () => index)
			)
	)
}

// An address as the page keeps it: its path and its search in any order.
function addressKey(url: URL) {
	return `${url.pathname}?${pipe([...url.searchParams], Array.map(String.String), Array.sort(Order.String), Array.join('&'))}`
}

// The link drawn for an address, a row unless told.
function linkAt(address: URL, kind = ROW) {
	const key = addressKey(address)
	return Array.findFirst(
		document.querySelectorAll<HTMLAnchorElement>(`a${kind}[href]`),
		link => link.checkVisibility() && addressKey(new URL(link.getAttribute('href') ?? '', address)) === key
	)
}

// The arrows, j and k walk the list's rows, also from what stands on one; from outside them they start at the open row. On a wall, whose tiles or boxes stand beside each other, an arrow goes where it points.
function stepRow(event: KeyboardEvent) {
	const step = Record.get(STEPS, event.key)
	const rows = rowsInSight()
	return pipe(
		rows,
		Array.findFirstIndex(row => row.contains(document.activeElement)),
		Option.match({
			onNone: () => Option.flatMap(step, () => homeRow(rows)),
			onSome: index =>
				pipe(
					resumeRow(rows, index),
					Option.orElse(() =>
						String.startsWith(event.key, 'Arrow') && rows[index]?.matches(BESIDE) === true
							? tileToward(event.key, index, rows)
							: Option.map(step, by => Number.clamp(index + by, {maximum: Number.decrement(rows.length), minimum: 0}))
					),
					Option.flatMap(at => Array.get(rows, at))
				)
		}),
		Option.map(focusStop)
	)
}

// A quick walk can start while Back still covers the list. Keep only navigation, never an action on the old page.
const returning = MutableRef.make(Option.none<(event: KeyboardEvent, key: Option.Option<typeof stepRow>) => boolean>())

function pageKey(event: KeyboardEvent) {
	return Array.contains(['Home', 'End', 'PageUp', 'PageDown', ' '], event.key)
}

function walkKey(event: KeyboardEvent, key: Option.Option<typeof stepRow>) {
	return event.key === 'Enter' || Option.contains(key, stepRow) || pageKey(event)
}

const reopen = MutableRef.make('')
const lastRow = MutableRef.make({again: false, at: -Infinity, blocked: false, href: '', side: '', x: 0, y: 0})

function returned() {
	MutableRef.set(reopen, MutableRef.get(lastRow).href)
}

function settleBack() {
	returned()
	const left = new URL(document.URL)
	const origin = document.activeElement
	const covered =
		Predicate.isNotNull(document.querySelector('dialog[open][data-opened]')) ||
		document.querySelector('[data-open] > nav')?.checkVisibility({visibilityProperty: true}) === false
	const action = {steps: Array.empty<{key: string; replay: () => void}>()}
	function hold(event: KeyboardEvent, key: Option.Option<typeof stepRow>) {
		if (event.key === 'Shift') return false
		// Once Enter opens detail, a page key must not scroll the list underneath it.
		const opening = Option.exists(Array.last(action.steps), step => step.key === 'Enter')
		if (opening && pageKey(event)) return true
		if (walkKey(event, key)) {
			if (covered && opening) return true
			action.steps = Array.append(action.steps, {
				key: event.key,
				replay: () => {
					if (event.key === 'Enter') document.querySelector<HTMLElement>(`a${ROW}:focus`)?.click()
					else Option.map(key, press => press(event))
				}
			})
		} else if (event.key === 'Escape') {
			action.steps = Array.filter(action.steps, step => step.key !== 'Enter')
		} else {
			MutableRef.set(returning, Option.none())
			return false
		}
		return true
	}
	MutableRef.set(returning, Option.some(hold))
	function settle(frames: number) {
		const destination = document.URL
		if (destination === left.href && frames > 0) {
			requestAnimationFrame(() => settle(Number.decrement(frames)))
			return
		}
		requestAnimationFrame(() => {
			if (!Option.contains(MutableRef.get(returning), hold)) return
			MutableRef.set(returning, Option.none())
			if (destination === left.href || document.URL !== destination || isCovered()) return
			const back = linkAt(left)
			// Ignore a stale row restored by the previous pane during a rapid open/back sequence.
			const restored = covered ? document.querySelector(`${ROW}:focus`) : origin
			if (!Array.contains([document.body, origin, restored, ...Option.toArray(back)], document.activeElement)) return
			Option.map(back, row => {
				const [place, edges] = [row.getBoundingClientRect(), scrollerOf(row).getBoundingClientRect()]
				if (place.bottom > edges.top && place.top < edges.bottom) row.focus({preventScroll: true})
				else focusStop(row)
			})
			for (const step of action.steps) step.replay()
		})
	}
	requestAnimationFrame(() => settle(30))
}

// Scroll the list directly from the page or a focused tile. A browser's own page scroll can still be moving when a fold takes its place.
function scrollList(event: KeyboardEvent) {
	const pane = document.activeElement?.closest('header')?.parentElement?.querySelector(':scope > [data-pane]')
	if (Predicate.isNotNullish(pane)) {
		return Option.flatMap(
			Option.fromNullishOr(
				pane.querySelector('[data-open] > [data-opened]') ?? pane.querySelector('nav[aria-label], [data-scroll]')
			),
			node => turnPage(event, node)
		)
	}
	// A queued key already prevented the browser from scrolling a focused link.
	const selector = event.defaultPrevented ? `${ROW}:focus` : `[data-tile] ${ROW}:focus`
	return pipe(
		document.activeElement === document.body ? homeRow() : first(selector),
		// With Shift the others select text.
		Option.filter(() => event.key === ' ' || !event.shiftKey),
		Option.flatMap(row => {
			if (event.key === 'End') {
				const end = wallEnd.get(row.closest('[data-count]') ?? row)
				if (Predicate.isNotUndefined(end)) {
					end()
					return Option.some(undefined)
				}
			}
			if (event.key === 'Home' && row.matches(`[data-tile] ${ROW}`)) {
				return Option.map(Array.head(rowsInSight()), focusStop)
			}
			return turnPage(event, scrollerOf(row))
		})
	)
}

// Back, pressed or reached by Escape, returns focus to the row that opened what it leaves, such as a run's row after its trace, wherever that row is drawn once the page has moved.
function onBack(event: MouseEvent) {
	if (!(event.target instanceof Element) || !isPlainClick(event)) return
	if (Predicate.isNotNull(event.target.closest('[data-back]'))) settleBack()
}

// The list's search, while its page is in sight.
function field() {
	const input = document.querySelector('[role=search] > input')
	return input instanceof HTMLInputElement && input.checkVisibility() ? Option.some(input) : Option.none()
}

function rowInView() {
	return Array.findFirst(
		rowsInSight(),
		row => row.getBoundingClientRect().top >= scrollerOf(row).getBoundingClientRect().top
	)
}

// What the keyboard was on before the search took it, else the first row in view.
const origin = MutableRef.make(Option.none<HTMLElement>())

function onFocusIn(event: FocusEvent) {
	if (event.target instanceof HTMLInputElement) MutableRef.set(returning, Option.none())
	// A search that already narrows the list keeps where it came from.
	if (!Option.exists(field(), input => input === event.target && String.isEmpty(input.value))) return
	MutableRef.set(origin, event.relatedTarget instanceof HTMLElement ? Option.some(event.relatedTarget) : rowInView())
}

// Gives the keyboard back to where the search took it from. The whole list draws its links anew, some frames after the query goes; focus that moved on meanwhile stays there.
function leaveSearch(frames: number) {
	const found = Option.flatMap(MutableRef.get(origin), element =>
		element.checkVisibility()
			? Option.some(element)
			: Option.flatMap(Option.fromNullishOr(element.getAttribute('href')), href =>
					linkAt(new URL(href, document.URL), '')
				)
	)
	if (Option.isNone(found) && frames > 0) {
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) leaveSearch(Number.decrement(frames))
		})
		return
	}
	pipe(
		found,
		Option.orElse(rowInView),
		Option.match({
			onNone: () => Option.map(field(), input => input.blur()),
			onSome: element => element.focus({preventScroll: true})
		})
	)
}

// Empties the search, if it holds a query, and tells the app.
function clearQuery() {
	return pipe(
		field(),
		Option.filter(input => String.isNonEmpty(input.value)),
		Option.map(input => {
			input.setRangeText('', 0, input.value.length)
			input.dispatchEvent(new Event('input', {bubbles: true}))
		})
	)
}

function onClear(event: MouseEvent) {
	if (!(event.target instanceof Element) || Predicate.isNull(event.target.closest('[data-search-clear]'))) return
	// Its press takes no focus, so the field keeps it or stays without; the click clears.
	if (event.type === 'mousedown') event.preventDefault()
	else clearQuery()
}

// What each key does outside text fields, held sheets and menus; none leaves the key to the page.
const KEYS: Readonly<Record<string, (event: KeyboardEvent) => Option.Option<void>>> = {
	' ': scrollList,
	'/': () => Option.map(field(), input => input.focus()),
	ArrowDown: stepRow,
	ArrowLeft: stepRow,
	ArrowRight: stepRow,
	ArrowUp: stepRow,
	End: scrollList,
	// Out of a reader or a page that found nothing first, else it clears the search, else it leaves what the page opened in place.
	Escape: () =>
		pipe(
			first(':is([data-reader], .ui-lone) [data-back]'),
			Option.map(found => found.click()),
			Option.orElse(() =>
				Option.map(clearQuery(), () => {
					// About half a second for the list to be whole again.
					requestAnimationFrame(() => leaveSearch(30))
				})
			),
			Option.orElse(() =>
				Option.map(first('[data-leaves]'), page => {
					settleBack()
					page.dispatchEvent(new CustomEvent(LEAVE))
				})
			)
		),
	Home: scrollList,
	PageDown: scrollList,
	PageUp: scrollList,
	j: stepRow,
	k: stepRow
}

// What each key does in the search: ↓ goes to what it found, Enter opens the first of it, and Escape in an empty one goes back to where it came from; a browser clears one with text by itself.
const FIELD_KEYS: typeof KEYS = {
	ArrowDown: () => Option.map(homeRow(), focusStop),
	Enter: () =>
		Option.map(homeRow(), row => {
			focusStop(row)
			row.click()
		}),
	Escape: () =>
		pipe(
			field(),
			Option.filter(input => String.isEmpty(input.value)),
			Option.map(() => leaveSearch(0))
		)
}

function sameSpot(event: MouseEvent, point: {readonly x: number; readonly y: number}) {
	return Math.hypot(event.clientX - point.x, event.clientY - point.y) < 12
}

function rowHref(event: MouseEvent) {
	return event.target instanceof Element ? (event.target.closest<HTMLAnchorElement>(ROW)?.href ?? '') : ''
}

function outsideMenu(target: Element) {
	const menus = Array.fromIterable(document.querySelectorAll('[popover="auto"]:popover-open'))
	return (
		Array.isReadonlyArrayNonEmpty(menus) &&
		Array.every(
			menus,
			menu => !menu.contains(target) && Predicate.isNull(target.closest(`[popovertarget="${CSS.escape(menu.id)}"]`))
		)
	)
}

// A press outside an open menu only closes it. A double press must not go through to the other pane.
function onAnyPress(event: PointerEvent) {
	MutableRef.set(returning, Option.none())
	const target = event.target instanceof Element ? event.target : document.body
	const side = target.closest('nav[aria-label], [data-opened], [data-tiles], dialog')?.tagName ?? ''
	const last = MutableRef.get(lastRow)
	const previous = MutableRef.getAndSet(reopen, '')
	if (
		String.isNonEmpty(side) &&
		String.isNonEmpty(last.side) &&
		side !== last.side &&
		event.timeStamp - last.at < 300 &&
		sameSpot(event, last)
	) {
		MutableRef.set(lastRow, {...last, at: event.timeStamp, blocked: true})
		return
	}
	const href = rowHref(event)
	MutableRef.set(lastRow, {
		again: previous === href,
		at: event.timeStamp,
		blocked: outsideMenu(target),
		href,
		side,
		x: event.clientX,
		y: event.clientY
	})
}

function replayRow(event: MouseEvent, press: {readonly href: string; readonly x: number; readonly y: number}) {
	if (sameSpot(event, press)) Option.map(linkAt(new URL(press.href)), row => row.click())
}

// A fold or live sort can move another row under a held finger. Touch browsers hit-test the synthetic click again, even with pointer capture.
function finishPress(event: MouseEvent) {
	const press = MutableRef.get(lastRow)
	if (press.blocked && event.button === 0) {
		swallow(event)
		return
	}
	if (event.detail === 0 || !isPlainClick(event) || String.isEmpty(press.href)) return
	// Escape or browser Back between taps makes the next one a new selection, even at the same spot.
	if (rowHref(event) === press.href && !(event.detail > 1 && press.again)) return
	swallow(event)
	if (event.type === 'click') replayRow(event, press)
}

// App keys come first: a key a screen already took, such as its own Escape, is not taken again.
function onKeyDown(event: KeyboardEvent) {
	if (event.isComposing || event.defaultPrevented || hasModifier(event) || isCovered()) return
	const inField = Option.exists(field(), input => input === event.target)
	if (typing(event) && !inField) return
	const key = Record.get(inField ? FIELD_KEYS : KEYS, event.key)
	if (
		Option.exists(MutableRef.get(returning), hold => hold(event, key)) ||
		Option.exists(key, press => Option.isSome(press(event)))
	) {
		event.preventDefault()
	}
}

function answer(event: KeyboardEvent, target: Element) {
	return {
		at: (event.key === 'Enter' || event.key === ' ') && target.matches('dialog button') ? event.timeStamp : -Infinity,
		question: target.matches('dialog[closedby="closerequest"] button')
	}
}

function repeatsAnswer(event: KeyboardEvent, target: Element, last: ReturnType<typeof answer>) {
	if (event.key !== 'Enter' && event.key !== ' ') return false
	if (event.repeat && target.matches('dialog[closedby="closerequest"] button')) return true
	if (event.timeStamp - last.at >= 300 && !(event.repeat && event.key === 'Enter')) return false
	return target.matches(ROW) || (last.question && target.matches('button'))
}

// One installation per page, however many views it mounts.
const installed = MutableRef.make(false)

// The keys every app shares: rows walk with ↑↓ or j and k and open with Enter, / searches where a page can, and Escape goes back.
export function layerKeyboard(root: HTMLElement) {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			if (MutableRef.getAndSet(installed, true)) return
			const signal = yield* Effect.abortSignal
			signal.addEventListener('abort', () => {
				MutableRef.set(installed, false)
			})
			addEventListener('popstate', returned, {signal})
			addEventListener('pointerdown', onAnyPress, {capture: true, signal})
			for (const type of PRESSES) addEventListener(type, finishPress, {capture: true, signal})
			const answered = MutableRef.make({at: -Infinity, question: false})
			// A second key press answering a dialog must not open the control its first press uncovers.
			addEventListener(
				'keydown',
				event => {
					if (!(event.target instanceof Element) || hasModifier(event) || event.isComposing) return
					// A bar stays usable while Back settles. Its next key is not meant for the returning row.
					if (event.target.matches('header *')) MutableRef.set(returning, Option.none())
					const last = MutableRef.getAndSet(answered, answer(event, event.target))
					if (repeatsAnswer(event, event.target, last)) {
						MutableRef.set(answered, {...last, at: event.timeStamp})
						event.preventDefault()
						event.stopPropagation()
					}
				},
				{capture: true, signal}
			)
			// A viewer can still hold the next arrow while its cancel is taking the page back.
			root.addEventListener(
				'cancel',
				event => {
					if (event.target instanceof Element && event.target.matches('dialog[data-opened]')) settleBack()
				},
				{capture: true, signal}
			)
			addEventListener(
				'keydown',
				event => {
					if (hasModifier(event) || event.shiftKey || event.isComposing || event.defaultPrevented) return
					if (!(event.target instanceof Element)) return
					// Keep a wall's arrow and the following Enter together even if focus is back before the pane settles.
					if (Predicate.isNull(event.target.closest(`dialog[data-opened], [data-tile] ${ROW}`))) {
						return
					}
					const key = Record.get(KEYS, event.key)
					if (
						(event.key === 'Escape' || walkKey(event, key)) &&
						Option.exists(MutableRef.get(returning), hold => hold(event, key))
					) {
						event.preventDefault()
						event.stopPropagation()
					}
				},
				{capture: true, signal}
			)
			addEventListener('keydown', onKeyDown, {signal})
			root.addEventListener('focusin', onFocusIn, {signal})
			root.addEventListener('mousedown', onClear, {signal})
			root.addEventListener('click', onClear, {signal})
			root.addEventListener('click', onBack, {signal})
		})
	)
}
