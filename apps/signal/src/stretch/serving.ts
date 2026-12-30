// What a worker does with each message, one after the other.
import {Cause, Effect, Layer, Stream} from 'effect'

// A job that fails ends the worker's work: whoever made it hears an error, as of a worker that does not load.
export function serving<M, E>(messages: Stream.Stream<MessageEvent<M>>, job: (message: M) => Effect.Effect<void, E>) {
	return messages.pipe(
		Stream.runForEach(event => job(event.data)),
		Effect.tapCause(cause => Effect.sync(() => reportError(Cause.squash(cause)))),
		Layer.effectDiscard
	)
}
