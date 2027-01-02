import type {Cause, Queue} from 'effect'
import {Array, Effect, HashSet, Number, Option, Order, Predicate, Record, Scheduler, Stream, Struct, pipe} from 'effect'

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

// What scrolls an element, whichever ancestor that is in the page's present shape.
export function scrollerOf(node: Element): Element {
	if (Predicate.isNull(node.parentElement)) return document.scrollingElement ?? node
	return Array.contains(['auto', 'scroll'], getComputedStyle(node.parentElement).overflowY)
		? node.parentElement
		: scrollerOf(node.parentElement)
}

export function sizeOf(node: Element) {
	// Mobile Safari can resize its viewport a frame before it lays the document out.
	const box = `${node.clientWidth} ${node.clientHeight}`
	return node === document.documentElement ? `${box} ${innerWidth} ${innerHeight}` : box
}

// What of a scroller shows.
function windowOf(node: Element) {
	const top = node === document.documentElement ? 0 : node.getBoundingClientRect().top
	return {bottom: top + node.clientHeight, top}
}

export function fullyShown(node: Element, item: Element) {
	const row = item.getBoundingClientRect()
	const box = windowOf(node)
	return row.top >= Number.decrement(box.top) && row.bottom <= Number.increment(box.bottom)
}

// How many tiles back a tall one can still be in view beside shorter ones, past the ones already above.
const BESIDE = 16

// The first of a list's items in view and the one after it, walked to from the last one found.
export function firstIn(node: Element, list: Element, last: Option.Option<Element>) {
	const line = Number.increment(windowOf(node).top)
	function isAbove(item: Element) {
		return item.getBoundingClientRect().bottom <= line
	}
	function before(item: Element, tries = BESIDE): Option.Option<Element> {
		const beside = Option.fromNullOr(item.previousElementSibling)
		return tries > 0 && Option.exists(beside, isAbove)
			? Option.flatMap(beside, one => before(one, Number.decrement(tries)))
			: beside
	}
	function walk(item: Element): Element {
		return pipe(
			before(item),
			Option.filter(Predicate.not(isAbove)),
			Option.orElse(() => Option.filter(Option.fromNullOr(item.nextElementSibling), () => isAbove(item))),
			Option.match({onNone: () => item, onSome: walk})
		)
	}
	const first = pipe(
		last,
		Option.filter(item => item.parentElement === list),
		Option.orElse(() => Option.fromNullOr(list.firstElementChild)),
		Option.map(walk),
		// Where the rest is still to be drawn, none is.
		Option.filter(item => !isAbove(item))
	)
	return Array.getSomes([first, Option.flatMapNullishOr(first, Struct.get('nextElementSibling'))])
}

// Where a tile starts and ends down the page.
export type Reach = {readonly bottom: number; readonly top: number}

// The runs of so many tiles with one that reaches into the view, and those of the tiles kept wherever they stand.
export function runsNear(
	tiles: readonly Reach[],
	view: Reach & {readonly kept: readonly number[]; readonly run: number}
) {
	return pipe(
		tiles,
		Array.flatMap((tile, at) => (tile.bottom > view.top && tile.top < view.bottom ? [at] : [])),
		Array.appendAll(view.kept),
		Array.map(at => Math.floor(at / view.run)),
		HashSet.fromIterable
	)
}

// The one rule for a reader's place: what they read stays on its line whatever moves around it, a fold or a change to the list, until they scroll. `locate` finds it. A focused or opened item that was whole in view comes along.
export function keepReading(
	node: Element,
	locate: (last: Option.Option<Element>) => readonly Element[] = () =>
		Array.fromNullishOr(
			document.elementFromPoint(innerWidth * 0.4, innerHeight / 3)?.closest('li, figure, p, article, section, header')
		)
) {
	const viewport = node === document.documentElement ? document : node
	// `stood` is how far under the top the last change left it, which the page's end can keep from its line.
	type Line = {readonly at: Element; readonly stood: number; readonly under: number}
	const place = {dirty: false, follow: Option.none<Element>(), left: 0, line: Array.empty<Line>(), size: ''}
	function first() {
		return Option.map(Array.head(place.line), Struct.get('at'))
	}
	function under(item: Element) {
		return item.getBoundingClientRect().top - windowOf(node).top
	}
	// The focused or opened item, while it is whole in view.
	function follow() {
		const item = node.querySelector(':focus') ?? node.querySelector('[data-row-link][aria-current="true"]')
		place.follow = Option.filter(Option.fromNullOr(item), found => fullyShown(node, found))
	}
	function remember() {
		place.dirty = false
		place.left = node.scrollTop
		place.size = sizeOf(node)
		place.line = node.scrollTop > 0 ? Array.map(locate(first()), at => ({at, stood: under(at), under: under(at)})) : []
	}
	function settleScroll() {
		if (!place.dirty || sizeOf(node) !== place.size) return
		remember()
		follow()
	}
	// What a new size scrolls says nothing of where the reader went. Never force layout on every scroll frame; settle once the scroll rests or before leaving.
	function scrolled() {
		if (Math.abs(node.scrollTop - place.left) < 1) return
		place.left = node.scrollTop
		place.dirty = true
	}
	function onHide() {
		if (document.visibilityState === 'hidden') settleScroll()
	}
	// A scroll of theirs that is still to be heard, which goes on from the line. One the browser cut short is none of theirs.
	function unheard() {
		if (sizeOf(node) !== place.size) return 0
		const by = node.scrollTop - place.left
		return by < 0 && node.scrollTop > node.scrollHeight - node.clientHeight - 2 ? 0 : by
	}
	// A scroll of theirs goes on from where it stood, anything else goes back to its line.
	function goal(item: Line, moved: number) {
		return moved === 0 ? item.under : item.stood - moved
	}
	function restore() {
		const isFold = sizeOf(node) !== place.size
		if (place.dirty && !isFold) {
			remember()
			follow()
			return
		}
		const moved = unheard()
		const kept = Array.findFirst(place.line, item => item.at.isConnected)
		Option.match(kept, {
			onNone: () => {
				if (moved === 0 && place.left === 0) node.scrollTo({top: 0})
			},
			onSome: item => {
				// In a fold, one shorter now than what was cut from it still shows.
				const least = isFold ? 2 - item.at.getBoundingClientRect().height : -Infinity
				const off = under(item.at) - Number.max(goal(item, moved), least)
				if (Math.abs(off) >= 1) node.scrollBy(0, off)
			}
		})
		// Once they scroll on, it is left where it is.
		if (moved === 0) Option.map(place.follow, item => item.scrollIntoView({block: 'nearest'}))
		if (moved !== 0 || Option.getOrUndefined(kept) !== place.line[0]) {
			remember()
			follow()
		} else {
			place.line = Array.map(place.line, item => ({...item, stood: under(item.at)}))
		}
		place.left = node.scrollTop
		place.size = sizeOf(node)
	}
	// Hidden, such as under an open chapter, it has no size, so it is taken back to its line once it shows.
	function resized() {
		if (sizeOf(node) !== place.size) restore()
	}
	remember()
	const resize = new ResizeObserver(resized)
	resize.observe(node)
	// The root's content can keep its height when the viewport gets taller and clamps scroll.
	if (viewport === document) addEventListener('resize', resized)
	// Someone who scrolls before the observer runs scrolls on from the line kept.
	const release = onTake(resized)
	viewport.addEventListener('scroll', scrolled, {passive: true})
	viewport.addEventListener('scrollend', settleScroll, {passive: true})
	document.addEventListener('visibilitychange', onHide)
	node.addEventListener('focusin', follow)
	return {
		// How far down the page will be once what they read stands at its new top, which `topOf` gives.
		aim: (topOf: (item: Element) => Option.Option<number>) => {
			if (place.dirty && sizeOf(node) === place.size) remember()
			return pipe(
				place.line,
				Array.map(item => Option.map(topOf(item.at), top => top - goal(item, unheard()))),
				Option.firstSomeOf,
				Option.getOrElse(() => node.scrollTop)
			)
		},
		first,
		// What comes next moves the page under them, and the reading goes on from there.
		forget: () => {
			place.line = []
			place.dirty = false
		},
		remember,
		restore,
		// Brings what was just opened into sight.
		show: () => {
			node.querySelector('[data-row-link][aria-current="true"]')?.scrollIntoView({block: 'nearest'})
		},
		stop: () => {
			resize.disconnect()
			removeEventListener('resize', resized)
			release()
			viewport.removeEventListener('scroll', scrolled)
			viewport.removeEventListener('scrollend', settleScroll)
			document.removeEventListener('visibilitychange', onHide)
			node.removeEventListener('focusin', follow)
		}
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

// Where the keys go on from once the list was scrolled past row `at`: the first one whole in view.
export function resumeRow(rows: readonly HTMLElement[], at: number) {
	const row = rows[at]
	if (Predicate.isUndefined(row)) return Option.none<number>()
	const pane = scrollerOf(row)
	const [box, place] = [windowOf(pane), row.getBoundingClientRect()]
	if (place.bottom > box.top && place.top < box.bottom) return Option.none<number>()
	return Array.findFirstIndex(rows, item => fullyShown(pane, item))
}

// The same among what is drawn, by the middle of each, which no slanted neighbour's box reaches into.
export function tileToward(key: string, at: number, tiles: readonly HTMLElement[]) {
	return edgesToward(
		key,
		at,
		Array.map(tiles, tile => {
			const box = tile.getBoundingClientRect()
			const [x, y] = [box.width / 6, box.height / 6]
			return {bottom: box.bottom - y, left: box.left + x, right: box.right - x, top: box.top + y}
		})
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
