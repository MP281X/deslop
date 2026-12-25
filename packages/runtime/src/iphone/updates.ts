import {Effect, Layer, Ref, Schema, Stream} from 'effect'

import {checkForUpdateAsync, fetchUpdateAsync, isEnabled, reloadAsync} from 'expo-updates'

import {activation, turned} from '#iphone/notifications.ts'

class UpdateError extends Schema.TaggedError<UpdateError, {readonly brand: unique symbol}>()('UpdateError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

function asked<A>(span: string, message: string, ask: () => PromiseLike<A>) {
	return Effect.withSpan(Effect.tryPromise({catch: cause => UpdateError.make({cause, message}), try: ask}), span)
}

const fetchNewer = Effect.gen(function* () {
	if (!(yield* asked('Updates.check', 'Could not ask for a new version', checkForUpdateAsync)).isAvailable) return false
	return (yield* asked('Updates.download', 'Could not download the new version', fetchUpdateAsync)).isNew
})

// A return to the app looks for a newer version, which starts once nobody sees the app: `unseen` waits and answers whether it still may, and `place` has the restart, and only that one, open where this left off.
export function layerUpdates<E>(
	unseen: Effect.Effect<boolean, E>,
	place: {readonly drop: Effect.Effect<void, E>; readonly keep: Effect.Effect<void, E>}
) {
	if (!isEnabled) return Layer.empty
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const fetched = yield* Ref.make(false)
			const look = Effect.gen(function* () {
				// Expo works in turn: a check that hangs without a network would hold the restart until somebody looks.
				if (yield* Ref.get(fetched)) return
				yield* Ref.set(fetched, yield* fetchNewer)
			})
			const restart = Effect.gen(function* () {
				if (!(yield* Ref.get(fetched)) || !(yield* unseen)) return
				yield* place.keep
				yield* Effect.tapError(
					asked('Updates.restart', 'Could not start the new version', reloadAsync),
					() => place.drop
				)
			})
			yield* Stream.mapEffect(activation, () => Effect.ignore(look, {log: 'Warn', message: 'No new version'})).pipe(
				Stream.merge(turned('background')),
				Stream.runForEach(() => Effect.ignore(restart, {log: 'Warn', message: 'The new version waits'})),
				Effect.forkScoped
			)
		})
	)
}
