import {Effect, Layer, Schema, Stream} from 'effect'

import {checkForUpdateAsync, fetchUpdateAsync, isEnabled, latestContext, reloadAsync} from 'expo-updates'

import {activation, turned} from '#iphone/notifications.ts'

class UpdateError extends Schema.TaggedError<UpdateError, {readonly brand: unique symbol}>()('UpdateError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

function asked<A>(message: string, ask: () => PromiseLike<A>) {
	return Effect.tryPromise({catch: cause => UpdateError.make({cause, message}), try: ask})
}

const fetchNewer = Effect.gen(function* () {
	if ((yield* asked('Could not ask for a new version', checkForUpdateAsync)).isAvailable) {
		yield* asked('Could not download the new version', fetchUpdateAsync)
	}
}).pipe(Effect.withSpan('Updates.fetchNewer'), Effect.ignore({log: 'Warn', message: 'No new version'}))

// A return to the app looks for a newer version, which starts once nobody sees the app: `unseen` waits and answers whether it still may, and `keepPlace` has the restart open where this left off.
export function layerUpdates<E>(unseen: Effect.Effect<boolean, E>, keepPlace: Effect.Effect<void, E>) {
	const restart = Effect.gen(function* () {
		if (!latestContext.isUpdatePending || !(yield* unseen)) return
		yield* keepPlace
		yield* asked('Could not start the new version', reloadAsync)
	})
	if (!isEnabled) return Layer.empty
	return Stream.mapEffect(activation, () => fetchNewer).pipe(
		Stream.merge(turned('background')),
		Stream.runForEach(() => Effect.ignore(restart, {log: 'Warn', message: 'The new version waits'})),
		Effect.forkScoped,
		Layer.effectDiscard
	)
}
