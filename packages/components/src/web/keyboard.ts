import {Array, Effect, Layer, MutableRef, Number, Option, Order, Predicate, Record, String, pipe} from 'effect'

import {hasModifier, isCovered, isPlainClick, scrollerOf, tileToward} from './layout.ts'
import {LEAVE, PRESSES, swallow} from './menu.ts'

const ROW = '[data-row-link]'
const LIST = '[data-pane]'
// A row of a wall: a tile's picture, or a box of squares.
const BESIDE = '[data-tile] *, [data-beside]'
// How much of what was read stays in sight as a key scrolls a page on, as in a browser.
const PAGE_OVERLAP = 40
// More pages than a list has.
const EVERY_PAGE = 1_000_000
// How far a key steps down a list.
const STEPS: Readonly<Record<string, number>> = {ArrowDown: 1, ArrowUp: -1, j: 1, k: -1}

function elements(scope: ParentNode, selector: string) {
	return Array.fromIterable(scope.querySelectorAll<HTMLElement>(selector))
}

function first(scope: ParentNode, selector: string) {
	return Option.fromNullishOr(scope.querySelector<HTMLElement>(selector))
}

// A key in a text field or an IME composition belongs to the field.
function typing(event: KeyboardEvent) {
	return (
		event.isComposing ||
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

function rowsOf(pane: HTMLElement) {
	// A list under an open item keeps its place unseen.
	return Array.filter(elements(pane, ROW), row => row.checkVisibility({visibilityProperty: true}))
}

// Where the keyboard starts on the list: the open row, else the first.
function homeRow(pane: HTMLElement) {
	const rows = rowsOf(pane)
	return pipe(
		rows,
		Array.findFirst(row => row.matches('[aria-current="true"]')),
		Option.orElse(() => Array.head(rows))
	)
}

function focusRow(row: HTMLElement) {
	row.focus({preventScroll: true})
	row.scrollIntoView({block: 'nearest'})
}

// An address as the page keeps it: its path and its search in any order.
function addressKey(url: URL) {
	return `${url.pathname}?${pipe([...url.searchParams], Array.map(String.String), Array.sort(Order.String), Array.join('&'))}`
}

// The link drawn for an address, a row unless told.
function linkAt(address: URL, kind = ROW) {
	return Array.findFirst(
		elements(document, `a${kind}[href]`),
		link =>
			link.checkVisibility() && addressKey(new URL(link.getAttribute('href') ?? '', address)) === addressKey(address)
	)
}

// During Back, a key can arrive after focus fell to the body but before it returns to the row.
const returning = MutableRef.make(Option.none<URL>())

// The page moves a frame or more after Back; the row whose address it left is looked for once it has.
function settleBack() {
	const left = new URL(document.URL)
	const origin = document.activeElement
	MutableRef.set(returning, Option.some(left))
	function settle(frames: number) {
		if (!Option.exists(MutableRef.get(returning), current => current === left)) return
		if (document.URL === left.href) {
			if (frames > 0) requestAnimationFrame(() => settle(Number.decrement(frames)))
			else MutableRef.set(returning, Option.none())
			return
		}
		const destination = document.URL
		requestAnimationFrame(() => {
			if (!Option.exists(MutableRef.get(returning), current => current === left)) return
			MutableRef.set(returning, Option.none())
			if (
				document.URL !== destination ||
				(document.activeElement !== document.body && document.activeElement !== origin)
			) {
				return
			}
			Option.map(linkAt(left), row => {
				const [place, edges] = [row.getBoundingClientRect(), scrollerOf(row).getBoundingClientRect()]
				// Still in sight, even cut by an edge, it leaves the page where it stands.
				if (place.bottom > edges.top && place.top < edges.bottom) row.focus({preventScroll: true})
				else focusRow(row)
			})
		})
	}
	requestAnimationFrame(() => settle(30))
}

// The arrows, j and k walk the list's rows, also from what stands on one; from outside them they start at the open row. On a wall, whose tiles or boxes stand beside each other, an arrow goes where it points.
function stepRow(event: KeyboardEvent) {
	const step = Record.get(STEPS, event.key)
	if (document.activeElement === document.body) {
		pipe(
			MutableRef.get(returning),
			Option.flatMap(left => linkAt(left)),
			Option.map(focusRow)
		)
	}
	return pipe(
		first(document, LIST),
		Option.flatMap(list => {
			const rows = rowsOf(list)
			return pipe(
				rows,
				Array.findFirstIndex(row => row.contains(document.activeElement)),
				Option.match({
					onNone: () => Option.flatMap(step, () => homeRow(list)),
					onSome: index =>
						String.startsWith(event.key, 'Arrow') && rows[index]?.matches(BESIDE) === true
							? Option.flatMap(tileToward(event.key, index, rows), at => Array.get(rows, at))
							: Option.flatMap(step, by =>
									Array.get(rows, Number.clamp(index + by, {maximum: Number.decrement(rows.length), minimum: 0}))
								)
				})
			)
		}),
		Option.map(focusRow)
	)
}

function firstRow() {
	return Option.flatMap(first(document, LIST), homeRow)
}

// The list scrolls by pages, or whole, while nothing has the focus: a browser scrolls only what has it, which on a page just opened is nothing.
function scrollList(event: KeyboardEvent, pages: number) {
	return pipe(
		firstRow(),
		// With Shift the others select text.
		Option.filter(() => document.activeElement === document.body && (event.key === ' ' || !event.shiftKey)),
		Option.map(row => {
			const scroller = scrollerOf(row)
			scroller.scrollBy(0, pages * (scroller.clientHeight - PAGE_OVERLAP))
		})
	)
}

// Back, pressed or reached by Escape, returns focus to the row that opened what it leaves, such as a run's row after its trace, wherever that row is drawn once the page has moved.
function onBack(event: MouseEvent) {
	if (
		!isPlainClick(event) ||
		!(event.target instanceof Element) ||
		Predicate.isNull(event.target.closest('[data-back]'))
	) {
		return
	}
	settleBack()
}

// The list's search, while its page is in sight.
function field() {
	return pipe(
		first(document, '.ui-search > input'),
		Option.filter(input => input instanceof HTMLInputElement),
		Option.filter(input => input.checkVisibility())
	)
}

function rowInView() {
	return Option.flatMap(first(document, LIST), list =>
		Array.findFirst(rowsOf(list), row => row.getBoundingClientRect().top >= scrollerOf(row).getBoundingClientRect().top)
	)
}

// What the keyboard was on before the search took it, else the first row in view.
const origin = MutableRef.make(Option.none<HTMLElement>())

function onFocusIn(event: FocusEvent) {
	// A search that already narrows the list keeps where it came from.
	if (!Option.exists(field(), input => input === event.target && String.isEmpty(input.value))) return
	MutableRef.set(
		origin,
		pipe(
			Option.fromNullishOr(event.relatedTarget),
			Option.filter(element => element instanceof HTMLElement),
			Option.orElse(rowInView)
		)
	)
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
	' ': event => scrollList(event, event.shiftKey ? -1 : 1),
	'/': () => Option.map(field(), input => input.focus()),
	ArrowDown: stepRow,
	ArrowLeft: stepRow,
	ArrowRight: stepRow,
	ArrowUp: stepRow,
	End: event => scrollList(event, EVERY_PAGE),
	// Out of a reader or a page that found nothing first, else it clears the search, else it leaves what the page opened in place.
	Escape: () =>
		pipe(
			first(document, ':is([data-reader], .ui-lone) [data-back]'),
			Option.map(found => found.click()),
			Option.orElse(() =>
				Option.map(clearQuery(), () => {
					// About half a second for the list to be whole again.
					requestAnimationFrame(() => leaveSearch(30))
				})
			),
			Option.orElse(() =>
				Option.map(first(document, '[data-leaves]'), page => {
					settleBack()
					page.dispatchEvent(new CustomEvent(LEAVE))
				})
			)
		),
	Home: event => scrollList(event, -EVERY_PAGE),
	PageDown: event => scrollList(event, 1),
	PageUp: event => scrollList(event, -1),
	j: stepRow,
	k: stepRow
}

// What each key does in the search: ↓ goes to what it found, Enter opens the first of it, and Escape in an empty one goes back to where it came from; a browser clears one with text by itself.
const FIELD_KEYS: typeof KEYS = {
	ArrowDown: () => Option.map(firstRow(), focusRow),
	Enter: () =>
		Option.map(firstRow(), row => {
			focusRow(row)
			row.click()
		}),
	Escape: () =>
		pipe(
			field(),
			Option.filter(input => String.isEmpty(input.value)),
			Option.map(() => leaveSearch(0))
		)
}

// Only a second press in the same spot can be meant for a row that just gave way to another pane.
const lastRow = MutableRef.make({at: -Infinity, side: '', x: 0, y: 0})

function secondPress(target: Element, event: PointerEvent) {
	const side = target.closest('nav[aria-label], [data-opened]')?.tagName ?? ''
	const last = MutableRef.getAndSet(lastRow, {at: event.timeStamp, side, x: event.clientX, y: event.clientY})
	return (
		String.isNonEmpty(side) &&
		String.isNonEmpty(last.side) &&
		side !== last.side &&
		event.timeStamp - last.at < 300 &&
		Math.hypot(event.clientX - last.x, event.clientY - last.y) < 12
	)
}

// A press outside an open menu closes it and does nothing else; the button that opened it closes it by itself.
function onAnyPress(event: PointerEvent) {
	for (const type of PRESSES) removeEventListener(type, swallow, true)
	const target = event.target instanceof Element ? event.target : document.body
	if (event.button !== 0) return
	const twice = secondPress(target, event)
	const menus = elements(document, '[popover="auto"]:popover-open')
	if (
		!twice &&
		(Array.isReadonlyArrayEmpty(menus) ||
			Array.some(
				menus,
				menu => menu.contains(target) || Predicate.isNotNull(target.closest(`[popovertarget="${CSS.escape(menu.id)}"]`))
			))
	) {
		return
	}
	for (const type of PRESSES) addEventListener(type, swallow, {capture: true, once: true})
}

// App keys come first: a key a screen already took, such as its own Escape, is not taken again.
function onKeyDown(event: KeyboardEvent) {
	if (event.isComposing || event.defaultPrevented || hasModifier(event) || isCovered()) return
	const inField = Option.exists(field(), input => input === event.target)
	if (typing(event) && !inField) return
	if (
		pipe(
			Record.get(inField ? FIELD_KEYS : KEYS, event.key),
			Option.flatMap(press => press(event)),
			Option.isSome
		)
	) {
		event.preventDefault()
	}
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
			addEventListener('pointerdown', onAnyPress, {capture: true, signal})
			addEventListener('keydown', onKeyDown, {signal})
			root.addEventListener('focusin', onFocusIn, {signal})
			root.addEventListener('mousedown', onClear, {signal})
			root.addEventListener('click', onClear, {signal})
			root.addEventListener('click', onBack, {signal})
		})
	)
}
