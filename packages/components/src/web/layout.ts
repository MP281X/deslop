import type {Cause} from 'effect'
import {Effect, MutableRef, Option, Queue, Stream} from 'effect'

import {Mount} from 'effect/ui'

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
