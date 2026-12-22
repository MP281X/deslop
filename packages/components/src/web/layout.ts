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

// How many frames an item must stand still before it is let go, and how many it is held at most.
const RESTS = 6

// Holds an item where it stood while the page takes a new shape: rows not drawn yet, heights not measured yet and the list's own corrections all move it. `selector` finds it in `within` once drawn, and until then its `standing` says about where it is. Whoever scrolls, presses or types takes over.
export function holdPlace(options: {
	readonly edge: () => number
	readonly selector: string
	readonly standing: Standing
	readonly within: HTMLElement
}) {
	const state = {frame: 0, frames: 0, holding: true, rests: 0}
	function stop() {
		cancelAnimationFrame(state.frame)
		state.holding = false
		for (const type of TAKES) removeEventListener(type, stop, {capture: true})
	}
	function hold() {
		const scroller = scrollerOf(options.within)
		const off = Option.match(Option.fromNullishOr(options.within.querySelector(options.selector)), {
			onNone: () => {
				const box = options.within.getBoundingClientRect()
				return box.top + options.standing.guess * box.height - options.edge()
			},
			onSome: item => {
				const box = item.getBoundingClientRect()
				// One shorter now than what was cut from it still shows.
				return box.top - options.edge() - Number.max(options.standing.under, 8 - box.height)
			}
		})
		const before = scroller.scrollTop
		if (Math.abs(off) >= 1) scroller.scrollTop += off
		state.rests = scroller.scrollTop === before ? Number.increment(state.rests) : 0
		state.frames = Number.increment(state.frames)
		if (state.rests >= RESTS || state.frames >= 45) stop()
		else state.frame = requestAnimationFrame(hold)
	}
	for (const type of TAKES) addEventListener(type, stop, {capture: true, passive: true})
	hold()
	return {holding: () => state.holding, stop}
}
