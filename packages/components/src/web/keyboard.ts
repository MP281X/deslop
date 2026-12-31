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
import {hasModifier, isCovered, isPlainClick, resumeRow, scrollerOf, tileToward, turnPage} from './layout.ts'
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

// The open row or the first one, or where the list was scrolled to since.
function homeRow(rows = rowsInSight()) {
	const at = pipe(
		rows,
		Array.findFirstIndex(row => row.matches('[aria-current="true"]')),
		Option.getOrElse(Function.constant(0))
	)
	return Array.get(
		rows,
		Option.getOrElse(resumeRow(rows, at), () => at)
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

// The page moves a frame or more after Back; the row whose address it left takes the focus once it has.
function settleBack(left = new URL(document.URL), frames = 30, origin = document.activeElement) {
	requestAnimationFrame(() => {
		const destination = document.URL
		if (destination === left.href) {
			if (frames > 0) settleBack(left, Number.decrement(frames), origin)
			return
		}
		requestAnimationFrame(() => {
			if (document.URL !== destination) return
			const back = Option.getOrUndefined(linkAt(left))
			if (Predicate.isUndefined(back)) return
			if (!Array.contains([document.body, origin, back], document.activeElement)) return
			const [place, edges] = [back.getBoundingClientRect(), scrollerOf(back).getBoundingClientRect()]
			// Still in sight, even cut by an edge, it leaves the page where it stands.
			if (place.bottom > edges.top && place.top < edges.bottom) back.focus({preventScroll: true})
			else focusStop(back)
		})
	})
}

// The list scrolls by pages while nothing has the focus: a browser scrolls only what has it, which on a page just opened is nothing. On a wall's tile Home and End go to the first and the last one.
function scrollList(event: KeyboardEvent) {
	// With Shift the others select text.
	if (event.shiftKey && event.key !== ' ') return Option.none()
	const rows = rowsInSight()
	if (document.activeElement === document.body) {
		return Option.flatMap(Array.head(rows), row => turnPage(event, scrollerOf(row)))
	}
	if (document.activeElement?.matches(`[data-tile] ${ROW}`) !== true) return Option.none()
	if (event.key !== 'Home' && event.key !== 'End') return Option.none()
	return Option.map(event.key === 'Home' ? Array.head(rows) : Array.last(rows), focusStop)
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

const lastPress = MutableRef.make({at: -Infinity, blocked: false, href: '', side: Option.none<Element>(), x: 0, y: 0})

function sameSpot(event: MouseEvent) {
	const last = MutableRef.get(lastPress)
	return Math.hypot(event.clientX - last.x, event.clientY - last.y) < 12
}

// A second press meant for what the first one closed or opened, such as a dialog, must not go through to what stands there now.
function passesThrough(event: MouseEvent | KeyboardEvent, target: Element) {
	const last = MutableRef.get(lastPress)
	const side = target.closest('dialog, nav[aria-label], [data-opened], [data-tiles]')
	const blocked =
		event.timeStamp - last.at < 300 &&
		Predicate.isNotNull(side) &&
		Option.exists(last.side, before => before !== side) &&
		(event instanceof KeyboardEvent || sameSpot(event))
	MutableRef.set(lastPress, {
		...last,
		at: event.timeStamp,
		blocked,
		side: blocked ? last.side : Option.fromNullOr(side)
	})
	return blocked
}

// A press outside an open menu only closes it.
function onAnyPress(event: PointerEvent) {
	const target = event.target instanceof Element ? event.target : document.body
	const blocked = passesThrough(event, target) || outsideMenu(target)
	MutableRef.update(lastPress, last => ({...last, blocked, href: rowHref(event), x: event.clientX, y: event.clientY}))
}

// A fold or live sort can move another row under a held finger, and a browser clicks what it finds there: the row pressed opens instead.
function finishPress(event: MouseEvent) {
	const press = MutableRef.get(lastPress)
	if (press.blocked) {
		swallow(event)
		return
	}
	if (event.detail === 0 || !isPlainClick(event) || String.isEmpty(press.href) || rowHref(event) === press.href) return
	swallow(event)
	if (event.type === 'click' && sameSpot(event)) Option.map(linkAt(new URL(press.href)), row => row.click())
}

function onAnswer(event: KeyboardEvent) {
	if ((event.key !== 'Enter' && event.key !== ' ') || !(event.target instanceof Element) || event.isComposing) return
	if (!passesThrough(event, event.target)) return
	event.preventDefault()
	event.stopPropagation()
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
			for (const type of PRESSES) addEventListener(type, finishPress, {capture: true, signal})
			addEventListener('keydown', onAnswer, {capture: true, signal})
			root.addEventListener(
				'cancel',
				event => {
					if (event.target instanceof Element && event.target.matches('dialog[data-opened]')) settleBack()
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
