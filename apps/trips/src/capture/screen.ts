import {Effect, Option} from 'effect'

import type {ActivitySnapshot} from '#activities/contract.ts'
import {RidesError} from '#rides/contract.ts'

export type ActivitySnapshotEncoded = typeof ActivitySnapshot.Encoded | undefined

export type ActivityModule = {
	addListener: (event: 'activityToken', callback: (reply: {value: unknown}) => void) => {remove: () => void}
	// The app's bundle, with `.dev` after it on the Simulator, whose tokens are Apple's sandbox ones.
	bundle: unknown
	openDocument: (uri: string) => PromiseLike<void>
	restoreActivities: (snapshot: ActivitySnapshotEncoded) => PromiseLike<void>
}

export const nativeCall = Effect.fn('Capture.nativeCall')(<A>(read: () => PromiseLike<A>, message: string) =>
	Effect.tryPromise({catch: cause => RidesError.make({cause: Option.some(cause), message}), try: read})
)
