import type {Cause} from 'effect'
import {Effect, Queue, Stream} from 'effect'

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
