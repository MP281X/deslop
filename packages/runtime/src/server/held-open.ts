import {Context, Deferred, Effect, Function, Layer, Stream} from 'effect'

import {HttpServerResponse} from 'effect/http'

// Resolves as the server begins to stop, before it waits for the answers still being written.
const Stopping = Context.Reference<Effect.Effect<void>>('@deslop/runtime/server/held-open/Stopping', {
	defaultValue: Function.constant(Effect.never)
})

// The one way a request is answered with a line left open for whatever happens next. Its span says it waits rather than works, or Scope reads the hours it stays open as one slow run; and it ends as the server stops, which otherwise waits for a listener that never leaves.
export function heldOpen<E>(
	answer: Stream.Stream<Uint8Array, E>,
	options: {readonly contentType?: string | undefined} = {}
) {
	return Effect.as(
		Effect.annotateCurrentSpan('rpc.stream', true),
		// oxlint-disable-next-line no-restricted-properties -- This is heldOpen.
		HttpServerResponse.stream(Stream.interruptWhen(answer, Effect.flatten(Stopping)), options)
	)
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
