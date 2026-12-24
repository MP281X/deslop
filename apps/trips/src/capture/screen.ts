import {Effect, Option, Schema} from 'effect'

import type {RunningActivities} from '#activities/contract.ts'
import {RidesError} from '#rides/contract.ts'

export type ActivityModule = {
	addListener: (event: 'activityToken', callback: (reply: {value: unknown}) => void) => {remove: () => void}
	// The app's bundle, with `.dev` after it on the Simulator, whose tokens are Apple's sandbox ones.
	bundle: unknown
	openDocument: (uri: string) => PromiseLike<void>
	restoreActivities: (running: typeof RunningActivities.Encoded) => PromiseLike<void>
}

export const nativeCall = Effect.fn('Capture.nativeCall')(<A>(read: () => PromiseLike<A>, message: string) =>
	Effect.tryPromise({catch: cause => RidesError.make({cause: Option.some(cause), message}), try: read})
)

export function decodeReply<S extends Schema.ConstraintDecoder<unknown>>(schema: S, message: string) {
	return (reply: unknown) =>
		Effect.mapError(Schema.decodeUnknownEffect(schema)(reply), cause =>
			RidesError.make({cause: Option.some(cause), message})
		)
}
