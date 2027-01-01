import {Context, Effect, FiberMap, Layer, Option, Queue} from 'effect'
import type {Tracer} from 'effect'

import type {NoteId} from './contract.ts'

// The notes to read, each with the request that asked, and the read of each note under way.
export class Runs extends Context.Service<Runs>()('@deslop/stash/notes/runs', {
	make: Effect.gen(function* () {
		const running = yield* FiberMap.make<NoteId, void, never>()
		return {
			// Asks the read to end; the fiber given back is done once its cleanup is.
			cancel: Effect.fn('Runs.cancel')(function* (id: NoteId) {
				const fiber = yield* FiberMap.get(running, id)
				for (const found of Option.toArray(fiber)) found.interruptUnsafe()
				return fiber
			}),
			requests: yield* Queue.unbounded<{
				readonly alone: boolean
				readonly id: NoteId
				readonly onlyIfMissing: boolean
				readonly request: Option.Option<Tracer.Span>
			}>(),
			running
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
