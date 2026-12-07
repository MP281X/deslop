import {Effect, Layer, Option, Queue, Schema, Stream} from 'effect'

import {
	addUpdatesStateChangeListener,
	checkForUpdateAsync,
	fetchUpdateAsync,
	isEnabled,
	latestContext,
	reloadAsync
} from 'expo-updates'
import AppState from 'react-native/Libraries/AppState/AppState'

import {restartAtom, restartRegistry} from '@deslop/components/native/update'

class UpdateError extends Schema.TaggedError<UpdateError>()('UpdateError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}

const restart = Effect.ignore(
	Effect.tryPromise({
		catch: cause => UpdateError.make({cause: Option.some(cause), message: 'Could not restart into the new version'}),
		try: () => reloadAsync()
	}),
	{log: 'Warn', message: 'Could not restart into the new version'}
)

// Downloads the newer version when the server has one; the state listener reports it once it is down.
const fetchNewer = Effect.tryPromise({
	catch: cause => UpdateError.make({cause: Option.some(cause), message: 'Could not check for a new version'}),
	try: () => checkForUpdateAsync()
}).pipe(
	Effect.flatMap(found => {
		if (!found.isAvailable) return Effect.void
		return Effect.tryPromise({
			catch: cause => UpdateError.make({cause: Option.some(cause), message: 'Could not download the new version'}),
			try: () => fetchUpdateAsync()
		})
	}),
	Effect.ignore({log: 'Warn', message: 'Could not fetch a new version'})
)

const foreground = Stream.callback<void>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			AppState.addEventListener('change', state => {
				if (state === 'active') Queue.offerUnsafe(queue, undefined)
			})
		),
		subscription => Effect.sync(() => subscription.remove())
	)
)

function report(options: {readonly pending: boolean}) {
	restartRegistry.set(restartAtom, options.pending ? Option.some(restart) : Option.none<Effect.Effect<void>>())
}

// Reports the version the launch downloaded in the background, and checks for one whenever the app returns to the foreground. Does nothing when updates are off, as in development.
export const layerUpdates = Layer.effectDiscard(
	Effect.gen(function* () {
		if (!isEnabled) return
		report({pending: latestContext.isUpdatePending})
		yield* Effect.acquireRelease(
			Effect.sync(() => addUpdatesStateChangeListener(event => report({pending: event.context.isUpdatePending}))),
			subscription => Effect.sync(() => subscription.remove())
		)
		yield* foreground.pipe(
			Stream.runForEach(() => fetchNewer),
			Effect.forkScoped
		)
	})
)
