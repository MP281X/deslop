import {Effect, Filter, Function, Option, Schema, Stream} from 'effect'

import {Subscription} from 'effect/ui'

import type {RunningActivities} from '#activities/contract.ts'
import {Handset} from '#board/screen.ts'
import type {ShareQueue} from '#board/screen.ts'
import {FlightsError} from '#flights/contract.ts'
import type {SettledShares, ShareId} from '#flights/screen.ts'

export type ActivityModule = {
	addListener: (event: 'activityToken', callback: (reply: {value: unknown}) => void) => {remove: () => void}
	// The app's bundle, with `.dev` after it on the Simulator, whose tokens are Apple's sandbox ones.
	bundle: unknown
	// Lets a queued share go.
	dropShare: (id: ShareId) => PromiseLike<void>
	openDocument: (uri: string) => PromiseLike<void>
	restoreActivities: (running: typeof RunningActivities.Encoded) => PromiseLike<void>
	// Sends a queued share again now and records the server's answer.
	retryShare: (id: ShareId) => PromiseLike<void>
	// Lets go of the shares the server took cleanly and reports the rest as `NativeShares`.
	settleShares: () => PromiseLike<unknown>
}

export const nativeCall = Effect.fn('Capture.nativeCall')(<A>(read: () => PromiseLike<A>, message: string) =>
	Effect.tryPromise({catch: cause => FlightsError.make({cause: Option.some(cause), message}), try: read})
)

export function decodeReply<S extends Schema.ConstraintDecoder<unknown>>(schema: S, message: string) {
	return (reply: unknown) =>
		Effect.mapError(Schema.decodeUnknownEffect(schema)(reply), cause =>
			FlightsError.make({cause: Option.some(cause), message})
		)
}

// One look at the queue; a look that fails is logged and the last one stands.
const settled = Effect.fnUntraced(function* (settle: Effect.Effect<SettledShares, FlightsError>) {
	return yield* Effect.option(
		Effect.tapError(settle, error => Effect.logWarning('Trips could not read its share queue', error))
	)
})

// Each look at one queue: on open, on every return to the front, and every few seconds while a share is on its way.
function looks(queue: ShareQueue, activation: Stream.Stream<void>, options: {readonly sending: boolean}) {
	return Stream.make(undefined).pipe(
		Stream.merge(activation),
		Stream.merge(options.sending ? Stream.tick('3 seconds') : Stream.empty),
		Stream.mapEffect(() => settled(queue.settle)),
		Stream.filterMap(Filter.fromPredicateOption(Function.identity))
	)
}

// The share queue as it stands, since its answer can land while Trips is open.
export function queuedShares<M>(options: {readonly sending: boolean}, show: (shares: SettledShares) => M) {
	return Subscription.make('shares', options.sending, sending =>
		Stream.unwrap(
			Handset.useSync(device =>
				Stream.fromIterable(Option.toArray(device.shares)).pipe(
					Stream.flatMap(queue => looks(queue, device.activation, {sending})),
					Stream.map(show)
				)
			)
		)
	)
}

// While shared bookings are read: how many are on their way.
export function sendingLabel(count: number) {
	return count === 1 ? 'Adding booking…' : `Adding ${count} bookings…`
}
