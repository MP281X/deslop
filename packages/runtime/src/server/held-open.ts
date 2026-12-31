import {Cause, Clock, Context, Deferred, Effect, Exit, Function, Layer, Stream} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {detached} from '#shared/spans.ts'

// Resolves as the server begins to stop, before it waits for the answers still being written.
const Stopping = Context.Reference<Effect.Effect<void>>('@deslop/runtime/server/held-open/Stopping', {
	defaultValue: Function.constant(Effect.never)
})

// Ends the request's span as its line opens, or Scope would read the hours it stays open as one slow run, and hear that a line which failed opens again only once it closes. The server says what it says of a request as it ends, too late for this one.
const opened = HttpServerRequest.HttpServerRequest.pipe(
	Effect.flatMap(request =>
		Effect.annotateCurrentSpan({
			'http.request.method': request.method,
			'http.response.status_code': 200,
			'rpc.stream': true
		})
	),
	Effect.andThen(Effect.zipWith(Effect.currentSpan, Clock.currentTimeNanos, (span, now) => span.end(now, Exit.void))),
	// A request nobody traces has no span.
	Effect.option
)

// The one way a request is answered with a line left open for whatever happens next. How it ended is a run of its own, hours after it opened, so one that broke is heard of; and it ends as the server stops, which otherwise waits for a listener that never leaves.
export function heldOpen<E>(
	answer: Stream.Stream<Uint8Array, E>,
	options: {readonly contentType?: string | undefined} = {}
) {
	const line = Stream.onExit(answer, exit =>
		Effect.exit(
			detached(
				'HeldOpen.line',
				Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause) ? Effect.failCause(exit.cause) : Effect.void
			)
		)
	)
	return Effect.as(
		opened,
		// oxlint-disable-next-line no-restricted-properties -- This is heldOpen.
		HttpServerResponse.stream(Stream.interruptWhen(line, Effect.flatten(Stopping)), options)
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
