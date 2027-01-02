import {AppState} from '@effect/ui-native/kit'

import {Deferred, Effect, Layer, MutableRef, Number, Option, Queue, Ref, Schema, Semaphore, Stream} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {Headers} from 'effect/http'
import {Atom, AtomRegistry} from 'effect/reactivity'
import {
	addUpdatesStateChangeListener,
	fetchUpdateAsync,
	isEnabled,
	reloadAsync,
	runtimeVersion,
	updateId
} from 'expo-updates'
import {Linking} from 'react-native'

import {Shell} from '#client/shell.ts'
import {Mismatch, UpdateApp} from '#client/version.ts'
import {FirstFrame, runningVersions} from '#iphone/telemetry.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {IPhoneRunning, IPhoneStanding} from '#shared/iphone-update.ts'
import {IPHONE_STANDING_PATH} from '#shared/origins.ts'

class UpdateError extends Schema.TaggedError<UpdateError, {readonly brand: unique symbol}>()('UpdateError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

function asked<A>(span: string, message: string, ask: () => PromiseLike<A>) {
	return Effect.withSpan(Effect.tryPromise({catch: cause => UpdateError.make({cause, message}), try: ask}), span)
}

// How this phone stands to its server's release, and where TestFlight has the build it needs, as the server said last.
export function phoneVersion<E, R>(origin: string, headers: Effect.Effect<Headers.Headers, E, R>) {
	const testFlight = MutableRef.make(Option.none<string>())
	const standing = Effect.gen(function* () {
		const running = runningVersions()
		const native = yield* Effect.fromOption(running.native)
		const runtime = yield* Effect.fromNullishOr(runtimeVersion)
		const urlParams = yield* Schema.encodeEffect(IPhoneRunning)(
			IPhoneRunning.make({bundle: running.bundle, native, runtime, update: Option.fromNullishOr(updateId)})
		)
		const sent = yield* headers
		const answer = yield* fetchDecoded(
			HttpClientRequest.get(`${origin}${IPHONE_STANDING_PATH}`, {headers: sent, urlParams}),
			okJson(IPhoneStanding),
			'10 seconds'
		)
		MutableRef.set(
			testFlight,
			Option.filter(answer.testFlight, () => answer.standing === 'TestFlight')
		)
		return answer.standing === 'TestFlight' ? ('Ready' as const) : answer.standing
	})
	return {standing: isEnabled ? Effect.option(standing) : Effect.succeedNone, testFlight}
}

// How far Expo is with what it downloads, from 0 to 1.
const downloaded = Stream.callback<number>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			addUpdatesStateChangeListener(event => {
				if (event.context.isDownloading) Queue.offerUnsafe(queue, event.context.downloadProgress)
			})
		),
		listener => Effect.sync(() => listener.remove())
	)
)

// A return to the app looks for a newer version, which starts once nobody sees the app. One that cannot read its server does not wait for that: it takes the version at once, and starts it as soon as that closes nothing.
export function layerUpdates<E>(
	may: {
		// Whether nothing stands open or is being typed in the app somebody looks at.
		readonly idle: Effect.Effect<boolean, E>
		// Waits, and answers whether the app may still start again unseen.
		readonly unseen: Effect.Effect<boolean, E>
	},
	// Has the restart, and only that one, open where this left off.
	place: {readonly drop: Effect.Effect<void, E>; readonly keep: Effect.Effect<void, E>},
	testFlight: MutableRef.MutableRef<Option.Option<string>>
) {
	if (!isEnabled) return UpdateApp.toLayer(() => Effect.void)
	return Layer.unwrap(
		Effect.gen(function* () {
			const frame = yield* FirstFrame
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const fetched = yield* Ref.make(false)
			// Expo works in turn: a check that hangs without a network would hold the restart until somebody looks.
			const look = (yield* Semaphore.make(1)).withPermit(
				Effect.gen(function* () {
					if (yield* Ref.get(fetched)) return true
					const found = yield* asked('Updates.download', 'Could not download the new version', fetchUpdateAsync)
					yield* Ref.set(fetched, found.isNew)
					return found.isNew
				})
			)
			const start = Effect.andThen(
				place.keep,
				Effect.tapError(asked('Updates.restart', 'Could not start the new version', reloadAsync), () => place.drop)
			)
			const restart = Effect.gen(function* () {
				if ((yield* Ref.get(fetched)) && (yield* may.unseen)) yield* start
			})
			function shows(progress: Option.Option<number>) {
				return Effect.sync(() =>
					registry.update(
						shell.mismatch,
						Option.map(mismatch => Mismatch.make({progress, standing: mismatch.standing}))
					)
				)
			}
			const showDownload = Stream.runForEach(downloaded, progress =>
				shows(Option.some(Number.clamp(progress, {maximum: 1, minimum: 0})))
			)
			// Downloads in sight, and says whether it may start: a release this phone failed to launch is not offered again.
			const take = Effect.scoped(
				Effect.gen(function* () {
					yield* Effect.acquireRelease(shows(Option.some(0)), () => shows(Option.none()))
					yield* Effect.forkScoped(showDownload)
					const isNew = yield* look
					if (!isNew) {
						registry.update(
							shell.mismatch,
							Option.map(() => Mismatch.make({progress: Option.none(), standing: 'Coming'}))
						)
					}
					return isNew
				})
			)
			const update = Effect.suspend(() =>
				Option.match(MutableRef.get(testFlight), {
					onNone: () => Effect.flatMap(take, isNew => (isNew ? start : Effect.void)),
					onSome: app =>
						asked('Updates.testFlight', 'TestFlight did not open', () =>
							Linking.openURL(`itms-beta://beta.itunes.apple.com/v1/app/${app}`)
						)
				})
			)
			const seen = Effect.gen(function* () {
				if ((yield* take) && (yield* may.idle)) yield* start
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
			yield* Deferred.await(frame).pipe(
				Effect.andThen(
					Atom.toStream(shell.mismatch).pipe(
						Stream.map(Option.exists(mismatch => mismatch.standing === 'Ready')),
						Stream.changes,
						Stream.filter(ready => ready && Option.isNone(MutableRef.get(testFlight))),
						Stream.runForEach(() => Effect.ignore(seen, {log: 'Warn', message: 'The new version waits for a press'}))
					)
				),
				Effect.forkScoped
			)
			return UpdateApp.toLayer(() => Effect.ignore(update, {log: 'Warn', message: 'The new version waits'}))
		})
	)
}
