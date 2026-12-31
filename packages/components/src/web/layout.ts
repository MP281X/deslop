import type {Cause, Queue} from 'effect'
import {Array, Effect, Number, Option, Order, Predicate, Record, Scheduler, Stream, Struct, pipe} from 'effect'

// What takes a held item over from the page.
const TAKES = ['wheel', 'touchstart', 'pointerdown', 'keydown']

function offTake(act: (event: Event) => void, target: EventTarget = window) {
	for (const type of TAKES) target.removeEventListener(type, act, {capture: true})
}

export function onTake(act: (event: Event) => void, target: EventTarget = window) {
	for (const type of TAKES) target.addEventListener(type, act, {capture: true, passive: true})
	return () => {
		offTake(act, target)
	}
}

// The page runs its work in tasks, after a paint. What an observer sends is drawn before it, such as new columns in the same frame as the new width.
export function watch<A>(install: (out: Queue.Queue<A, Cause.Done>) => () => void) {
	return Stream.provideService(
		Stream.callback<A>(out =>
			Effect.acquireRelease(
				Effect.sync(() => install(out)),
				Effect.sync
			)
		),
		Scheduler.Scheduler,
		new Scheduler.MixedScheduler('sync')
	)
}

// A sheet, menu or popover holds the keys and presses while it is open.
export function isCovered() {
	return Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))
}

// Watches a subtree and calls `settle` once a frame, however many changes the frame brings; `disconnect` also drops a call still waiting.
export function observeByFrame(settle: () => void) {
	const pending = {frame: Option.none<number>()}
	const observer = new MutationObserver(() => {
		if (Option.isSome(pending.frame)) return
		const frame = requestAnimationFrame(() => {
			pending.frame = Option.none()
			settle()
		})
		pending.frame = Option.some(frame)
	})
	return {
		disconnect: () => {
			observer.disconnect()
			Option.map(pending.frame, cancelAnimationFrame)
			pending.frame = Option.none()
		},
		observe: observer.observe.bind(observer)
	}
}

// What scrolls an element, whichever ancestor that is in the page's present shape.
export function scrollerOf(node: Element): Element {
	if (Predicate.isNull(node.parentElement)) return document.scrollingElement ?? node
	return Array.contains(['auto', 'scroll'], getComputedStyle(node.parentElement).overflowY)
		? node.parentElement
		: scrollerOf(node.parentElement)
}

export function sizeOf(node: HTMLElement) {
	// Mobile Safari can resize its viewport a frame before it lays the document out.
	const box = `${node.clientWidth} ${node.clientHeight}`
	return node === document.documentElement ? `${box} ${innerWidth} ${innerHeight}` : box
}

export function fullyShown(node: Element, item: Element) {
	const row = item.getBoundingClientRect()
	const box = node.getBoundingClientRect()
	return row.top >= Number.decrement(box.top) && row.bottom <= Number.increment(box.bottom)
}

// Keep the same line across folds. A narrower page can run out of scroll: only a new scroll changes the remembered line.
export function keepReading(
	node: HTMLElement,
	locate = () =>
		document.elementFromPoint(innerWidth * 0.4, innerHeight / 3)?.closest('li, figure, p, article, section, header') ??
		node
) {
	const viewport = node === document.documentElement ? document : node
	const place = {at: locate(), follow: false, left: node.scrollTop, size: sizeOf(node), under: 0}
	function offset() {
		if (place.at === node) return -node.scrollTop
		return place.at.getBoundingClientRect().top - (viewport === document ? 0 : node.getBoundingClientRect().top)
	}
	function remember() {
		if (sizeOf(node) !== place.size) return false
		place.left = node.scrollTop
		place.at = node.scrollTop > 0 ? locate() : node
		place.under = offset()
		return true
	}
	// Tab can reveal a link and the reader can fold before the scroll event arrives.
	function focused(event: FocusEvent) {
		// A split can hand focus back without scrolling to a row the reader left behind.
		place.follow =
			node.matches('main') ||
			(viewport !== document && event.target instanceof Element && fullyShown(node, event.target))
	}
	function scrolled() {
		if (Math.abs(node.scrollTop - place.left) < 1 || !remember() || viewport === document) return
		place.follow =
			Predicate.isNotNull(document.activeElement) &&
			node.contains(document.activeElement) &&
			fullyShown(node, document.activeElement)
	}
	remember()
	function restore() {
		if (node.clientWidth === 0 || sizeOf(node) === place.size) return
		place.size = sizeOf(node)
		// The browser repositions the document and rows itself. In a reader, let a wheel still moving finish.
		const top: number = node.scrollTop
		if (node.matches('main') && top !== place.left && top < node.scrollHeight - node.clientHeight) {
			place.at = node
			place.under = -top
		} else if (place.at.isConnected) {
			node.scrollBy(0, offset() - place.under)
		}
		// Reveal a focused row or link only until the reader scrolls away. Keep the line for the way back.
		if (place.follow && node.checkVisibility({visibilityProperty: true})) {
			node.querySelector(':focus')?.scrollIntoView({block: 'nearest'})
		}
		place.left = node.scrollTop
	}
	const resize = new ResizeObserver(restore)
	// The root's content can keep its height when the viewport gets taller and clamps scroll.
	if (viewport === document) addEventListener('resize', restore)
	resize.observe(node)
	// Someone who scrolls before the observer runs scrolls on from the line kept.
	const release = onTake(restore)
	viewport.addEventListener('scroll', scrolled, {passive: true})
	node.addEventListener('focusin', focused)
	return {
		remember,
		settled: () => sizeOf(node) === place.size,
		stop: () => {
			resize.disconnect()
			removeEventListener('resize', restore)
			release()
			viewport.removeEventListener('scroll', scrolled)
			node.removeEventListener('focusin', focused)
		}
	}
}

// Where an item stands: how far under the edge it scrolls beneath, and how far down its list, from 0 to 1, for when it is no longer drawn.
export type Standing = {readonly guess: number; readonly under: number}

export function standingOf(item: HTMLElement, options: {readonly edge: number; readonly within: HTMLElement}) {
	const box = item.getBoundingClientRect()
	return {
		guess: (box.top - options.within.getBoundingClientRect().top) / Number.max(1, options.within.offsetHeight),
		under: box.top - options.edge
	}
}

// Holds an item where it stood while the page takes a new shape: rows not drawn yet, heights not measured yet and the list's own corrections all move it. `selector` finds it in `within` once drawn, and until then its `standing` says about where it is. It gives way to `shown`, such as the focused item, only when less than its `part` would show, and only as far as it needs. Whoever scrolls, presses or types takes over; `left` says where the hold left the page, and `place` brings it there at once, for rows just drawn anew.
export function holdPlace(options: {
	readonly edge: () => number
	// How many frames it must stand still before it is let go, and how many it is held at most.
	readonly frames: {readonly most: number; readonly rest: number}
	readonly selector: string
	readonly shown: () => Option.Option<{readonly guess: number; readonly part: number; readonly selector: string}>
	readonly standing: Standing
	readonly within: HTMLElement
}) {
	const state = {frame: 0, frames: 0, gave: false, holding: true, left: 0, rests: 0}
	function stop() {
		cancelAnimationFrame(state.frame)
		state.holding = false
		offTake(stop)
	}
	// How far under the edge an item stands, drawn or by about how far down the list it is.
	function find(selector: string, guess: number) {
		const list = options.within.getBoundingClientRect()
		const box = options.within.querySelector(selector)?.getBoundingClientRect()
		return {
			drawn: Predicate.isNotUndefined(box),
			height: box?.height ?? 0,
			under: (box?.top ?? list.top + guess * list.height) - options.edge()
		}
	}
	function place() {
		const scroller = scrollerOf(options.within)
		const item = find(options.selector, options.standing.guess)
		// One shorter now than what was cut from it still shows.
		const back = item.under - (item.drawn ? Number.max(options.standing.under, 8 - item.height) : 0)
		// How far the page scrolls to show the other one, when bringing the item back would hide it.
		const giving = Option.flatMap(options.shown(), shown => {
			const other = find(shown.selector, shown.guess)
			const under = other.under - back
			const pane = scroller.getBoundingClientRect().bottom - options.edge()
			const shows = Number.min(pane, under + other.height) - Number.max(0, under)
			// One of the two may be too far off to be drawn. Then the item goes first, until it stands, and the other one stays once it was shown.
			const isBoth = item.drawn && other.drawn
			if (isBoth && Number.increment(shows) >= Number.min(pane, other.height) * shown.part) return Option.none()
			if (!isBoth && !state.gave && Math.abs(back) >= 1) return Option.none()
			if (!other.drawn) return Option.some(other.under - pane / 2)
			const room = pane - other.height
			return Option.some(other.under - (under < 0 ? Number.min(0, room) : Number.max(0, room)))
		})
		const off = Option.getOrElse(giving, () => back)
		const before = scroller.scrollTop
		if (Math.abs(off) >= 1) scroller.scrollTop += off
		state.gave = Option.isSome(giving)
		state.left = scroller.scrollTop
		return state.left === before
	}
	function hold() {
		state.rests = place() ? Number.increment(state.rests) : 0
		state.frames = Number.increment(state.frames)
		if (state.rests >= options.frames.rest || state.frames >= options.frames.most) stop()
		else state.frame = requestAnimationFrame(hold)
	}
	onTake(stop)
	hold()
	return {
		// Once a live update has placed the columns, another correction would chase their scroll-dependent offsets.
		compensate: (by: number) => {
			stop()
			state.left += by
		},
		holding: () => state.holding,
		left: () => state.left,
		place,
		stop
	}
}

export type Edges = {readonly bottom: number; readonly left: number; readonly right: number; readonly top: number}

// How far an arrow goes from one tile to another, none where it does not lead there.
function wayTo(key: string, from: Edges, to: Edges) {
	const isBeside = to.top < from.bottom && to.bottom > from.top
	const isInColumn = to.left < from.right && to.right > from.left
	return pipe(
		{
			ArrowDown: isInColumn && to.top - from.bottom,
			ArrowLeft: isBeside && from.left - to.right,
			ArrowRight: isBeside && to.left - from.right,
			ArrowUp: isInColumn && from.top - to.bottom
		}[key],
		Option.liftPredicate(Predicate.isNumber),
		Option.filter(Number.isGreaterThanOrEqualTo(0)),
		Option.map(Number.round(0))
	)
}

const byWay = Order.mapInput(Order.Number, (way: {readonly away: number}) => way.away)

// A wall knows when its last batch is ready, also for End pressed from the page.
export const wallEnd = new WeakMap<Element, () => void>()

// Where an arrow leads from tile `at` where each has its own height: the nearest that way, and of those as near the first.
export function edgesToward(key: string, at: number, tiles: readonly Edges[]) {
	if (key === 'Home') return Option.some(0)
	if (key === 'End') return Option.some(Number.decrement(tiles.length))
	return pipe(
		Array.get(tiles, at),
		Option.flatMap(from => {
			const ways = Array.getSomes(
				Array.map(tiles, (to, index) => Option.map(wayTo(key, from, to), away => ({away, index})))
			)
			return Array.isReadonlyArrayNonEmpty(ways) ? Option.some(Array.min(ways, byWay)) : Option.none()
		}),
		Option.map(Struct.get('index'))
	)
}

// Only the middle of a panel counts: a slanted neighbour's box can reach past its edge.
function middle(box: DOMRect) {
	const [x, y] = [box.width / 6, box.height / 6]
	return {bottom: box.bottom - y, left: box.left + x, right: box.right - x, top: box.top + y}
}

// A page key or wheel can leave focus off screen. Resume at the visible edge it went past.
export function resumeRow(rows: readonly HTMLElement[], at: number) {
	const row = rows[at]
	if (Predicate.isUndefined(row)) return Option.none<number>()
	const pane = scrollerOf(row)
	const top = pane === document.scrollingElement ? 0 : pane.getBoundingClientRect().top
	const bottom = top + pane.clientHeight
	const focus = row.getBoundingClientRect()
	// A strip of the old row may still show after Page Down. Returning to it would undo the page key.
	// When that row still has focus the arrows instead carry on from it in their own column.
	const margin = row.contains(document.activeElement) ? 0 : Number.min(focus.height, pane.clientHeight) / 2
	const above = focus.bottom <= top + margin
	if (!above && focus.top < bottom - margin) return Option.none<number>()
	function visible(item: HTMLElement) {
		const box = item.getBoundingClientRect()
		return (
			((above ? box.top >= top && box.top < bottom : box.bottom > top && box.bottom <= bottom) ||
				(box.top < top && box.bottom > bottom)) &&
			scrollerOf(item) === pane
		)
	}
	// Even after a page key, an arrow carries on in the column it came from.
	const column = middle(focus)
	const find = above ? Array.findFirstIndex : Array.findLastIndex
	return pipe(
		rows,
		find(item => {
			if (!visible(item)) return false
			const box = middle(item.getBoundingClientRect())
			return box.left < column.right && box.right > column.left
		}),
		Option.orElse(() => find(rows, visible))
	)
}

// The same among what is drawn, by the middle of each, which no slanted neighbour's box reaches into.
export function tileToward(key: string, at: number, tiles: readonly HTMLElement[]) {
	return edgesToward(
		key,
		at,
		Array.map(tiles, tile => middle(tile.getBoundingClientRect()))
	)
}

export function hasModifier(event: KeyboardEvent | MouseEvent) {
	return event.ctrlKey || event.metaKey || event.altKey
}

// Page keys also work from controls outside the scroll area. Space still presses a button.
export function turnPage(event: KeyboardEvent, area: Element) {
	if (hasModifier(event) || (event.shiftKey && event.key !== ' ')) return Option.none()
	if (event.key === ' ' && event.target instanceof Element && event.target.matches('button, input, select')) {
		return Option.none()
	}
	// Leave a line of the old page in view.
	const step = area.clientHeight - 40
	return pipe(
		{
			' ': event.shiftKey ? -step : step,
			End: area.scrollHeight,
			Home: -area.scrollHeight,
			PageDown: step,
			PageUp: -step
		},
		Record.get<string>(event.key),
		Option.map(distance => area.scrollBy(0, distance))
	)
}

// Any other click keeps what the browser does with a link.
export function isPlainClick(event: MouseEvent) {
	return event.button === 0 && !event.shiftKey && !hasModifier(event)
}
