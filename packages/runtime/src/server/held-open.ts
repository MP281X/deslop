import {Context, Deferred, Effect, Function, Layer, Stream} from 'effect'

// Resolves as the server begins to stop, before it waits for the answers still being written.
const Stopping = Context.Reference<Effect.Effect<void>>('@deslop/runtime/server/held-open/Stopping', {
	defaultValue: Function.constant(Effect.never)
})

// Ends an answer left open for whatever happens next as the server stops, which otherwise waits for a listener that never leaves.
export function untilStop<A, E, R>(answer: Stream.Stream<A, E, R>) {
	return Stream.interruptWhen(answer, Effect.flatten(Stopping))
}

// Built after the server, so it is the first to close.
export function layerHeldOpen<A, E, R>(server: Layer.Layer<A, E, R>) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const stopping = yield* Deferred.make<void>()
			return Layer.effectDiscard(Effect.addFinalizer(() => Deferred.succeed(stopping, undefined))).pipe(
				Layer.provideMerge(server),
				Layer.provide(Layer.succeed(Stopping, Deferred.await(stopping)))
			)
		})
	)
}
