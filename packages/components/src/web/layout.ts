import type {Cause} from 'effect'
import {Array, Effect, MutableRef, Number, Option, Predicate, Queue, Stream} from 'effect'

import {Mount} from 'effect/ui'

// What takes a held item over from the page.
const TAKES = ['wheel', 'touchstart', 'pointerdown', 'keydown']

export function watch<A>(install: (out: Queue.Queue<A, Cause.Done>) => () => void) {
	return Stream.callback<A>(out =>
		Effect.acquireRelease(
			Effect.sync(() => install(out)),
			Effect.sync
		)
	)
}
export const WatchLayout = Mount.makeStream('WatchDesignLayout', {args: {}}, (node: unknown) =>
	watch<{readonly height: number; readonly width: number}>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The design layout mount needs an HTML element')
		const observer = new ResizeObserver(() => {
			const bounds = node.getBoundingClientRect()
			Queue.offerUnsafe(out, {height: bounds.height, width: bounds.width})
		})
		observer.observe(node)
		return () => observer.disconnect()
	})
)

// Watches a subtree and calls `settle` once a frame, however many changes the frame brings; `disconnect` also drops a call still waiting.
export function observeByFrame(settle: () => void) {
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
	return {
		disconnect: () => {
			observer.disconnect()
			Option.map(MutableRef.get(frame), cancelAnimationFrame)
			MutableRef.set(frame, Option.none())
		},
		observe: (node: Node, options: MutationObserverInit) => {
			observer.observe(node, options)
		}
	}
}

// What scrolls an element, whichever ancestor that is in the page's present shape.
export function scrollerOf(node: Element): Element {
	if (Predicate.isNull(node.parentElement)) return document.scrollingElement ?? node
	return Array.contains(['auto', 'scroll'], getComputedStyle(node.parentElement).overflowY)
		? node.parentElement
		: scrollerOf(node.parentElement)
}

// Where an item stands: how far under the edge it scrolls beneath, and how far down its list, from 0 to 1, for when it is no longer drawn.
export type Standing = {readonly guess: number; readonly under: number}

export function standingOf(
	item: HTMLElement,
	options: {readonly edge: number; readonly within: HTMLElement}
): Standing {
	const box = item.getBoundingClientRect()
	return {
		guess: (box.top - options.within.getBoundingClientRect().top) / Number.max(1, options.within.offsetHeight),
		under: box.top - options.edge
	}
}

// Holds an item where it stood while the page takes a new shape: rows not drawn yet, heights not measured yet and the list's own corrections all move it. `selector` finds it in `within` once drawn, and until then its `standing` says about where it is. It gives way to `shown`, such as the focused item, only when less than its `part` would show, and only as far as it needs. Whoever scrolls, presses or types takes over; `left` says where the hold left the page.
export function holdPlace(options: {
	readonly edge: () => number
	// How many frames it must stand still before it is let go, and how many it is held at most.
	readonly frames: {readonly most: number; readonly rest: number}
	readonly selector: string
	readonly shown?: () => Option.Option<{
		readonly after: boolean
		readonly guess: number
		readonly part: number
		readonly selector: string
	}>
	readonly standing: Standing
	readonly within: HTMLElement
}) {
	const state = {frame: 0, frames: 0, gave: false, holding: true, left: 0, rests: 0}
	function stop() {
		cancelAnimationFrame(state.frame)
		state.holding = false
		for (const type of TAKES) removeEventListener(type, stop, {capture: true})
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
	function hold() {
		const scroller = scrollerOf(options.within)
		const item = find(options.selector, options.standing.guess)
		// One shorter now than what was cut from it still shows.
		const back = item.under - (item.drawn ? Number.max(options.standing.under, 8 - item.height) : 0)
		// How far the page scrolls to show the other one, when bringing the item back would hide it.
		const giving = Option.flatMap(options.shown?.() ?? Option.none(), shown => {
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
			return Option.some(other.under - (shown.after ? Number.max(0, room) : Number.min(0, room)))
		})
		const off = Option.getOrElse(giving, () => back)
		const before = scroller.scrollTop
		if (Math.abs(off) >= 1) scroller.scrollTop += off
		state.gave = Option.isSome(giving)
		state.left = scroller.scrollTop
		state.rests = state.left === before ? Number.increment(state.rests) : 0
		state.frames = Number.increment(state.frames)
		if (state.rests >= options.frames.rest || state.frames >= options.frames.most) stop()
		else state.frame = requestAnimationFrame(hold)
	}
	for (const type of TAKES) addEventListener(type, stop, {capture: true, passive: true})
	hold()
	return {holding: () => state.holding, left: () => state.left, stop}
}
