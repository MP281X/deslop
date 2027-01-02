import {AppState} from '@effect/ui-native/kit'

import {Deferred, Effect, Layer, Ref, Schema, Stream} from 'effect'

import {fetchUpdateAsync, isEnabled, reloadAsync} from 'expo-updates'

import {FirstFrame} from '#iphone/telemetry.ts'

class UpdateError extends Schema.TaggedError<UpdateError, {readonly brand: unique symbol}>()('UpdateError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

function asked<A>(span: string, message: string, ask: () => PromiseLike<A>) {
	return Effect.withSpan(Effect.tryPromise({catch: cause => UpdateError.make({cause, message}), try: ask}), span)
}

// A return to the app looks for a newer version, which starts once nobody sees the app: `unseen` waits and answers whether it still may, and `place` has the restart, and only that one, open where this left off.
export function layerUpdates<E>(
	unseen: Effect.Effect<boolean, E>,
	place: {readonly drop: Effect.Effect<void, E>; readonly keep: Effect.Effect<void, E>}
) {
	if (!isEnabled) return Layer.empty
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const frame = yield* FirstFrame
			const fetched = yield* Ref.make(false)
			const look = Effect.gen(function* () {
				// Expo works in turn: a check that hangs without a network would hold the restart until somebody looks.
				if (yield* Ref.get(fetched)) return
				yield* Ref.set(
					fetched,
					(yield* asked('Updates.download', 'Could not download the new version', fetchUpdateAsync)).isNew
				)
			})
			const restart = Effect.gen(function* () {
				if (!(yield* Ref.get(fetched)) || !(yield* unseen)) return
				yield* place.keep
				yield* Effect.tapError(
					asked('Updates.restart', 'Could not start the new version', reloadAsync),
					() => place.drop
				)
			})
			// Start listening after the first commit is on screen, even for a launch that began in the background.
			// Ignore inactive (Control Centre) and keep the latest transition while Expo is busy.
			yield* frame.pipe(
				Deferred.await,
				Effect.andThen(AppState.get),
				Stream.fromEffect,
				Stream.concat(AppState.changes),
				Stream.filter(state => state === 'active' || state === 'background'),
				Stream.changes,
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.runForEach(state =>
					state === 'active'
						? Effect.ignore(look, {log: 'Warn', message: 'No new version'})
						: Effect.ignore(restart, {log: 'Warn', message: 'The new version waits'})
				),
				Effect.forkScoped
			)
		})
	)
}
