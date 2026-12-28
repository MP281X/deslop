// Piece 1 entry: opening + sitting states, WebGPU renderer, first 40 m stretch and local running.
// Piece 2 (#lobby/friends.ts) loads dynamically right after the first picture.
import {Cause, Effect, FiberSet, Layer, MutableRef, Option, Predicate} from 'effect'

import {FetchHttpClient} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {layerWebTelemetry} from '@deslop/runtime/web/telemetry'

import {startOpening} from '#stage/opening.ts'
import {playGame} from '#stage/play.ts'
import type {FriendsSession} from '#stage/play.ts'
import {Watch} from '#stage/watch.ts'

class FriendsBundleError {
	readonly _tag = 'FriendsBundleError'
	readonly cause: unknown
	constructor(options: {readonly cause: unknown}) {
		this.cause = options.cause
	}
}

Effect.gen(function* () {
	const watch = yield* Watch.make
	watch.opens('start')
	const opening = yield* startOpening()
	addEventListener('error', event => {
		opening.fault(event.message)
		watch.fault(Cause.die(event.error ?? event.message))
	})
	addEventListener('unhandledrejection', event => {
		opening.fault(`${event.reason}`)
		watch.fault(Cause.die(event.reason))
	})
	const screen = document.getElementById('screen')
	if (Predicate.isNull(screen)) return yield* Effect.die('Signal has no page to play on')

	const friends = MutableRef.make(Option.none<FriendsSession>())
	const friendsRequested = MutableRef.make(false)
	const runAsync = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()

	return yield* Effect.tapCause(
		playGame({
			friends,
			onLand: land => {
				if (friendsRequested.current) return
				friendsRequested.current = true
				const entryPath = new URL(import.meta.url).pathname
				runAsync(
					Effect.tryPromise({
						catch: cause => new FriendsBundleError({cause}),
						try: () => import('#stage/friends.ts')
					}).pipe(
						Effect.flatMap(mod =>
							mod.startFriends(entryPath, land, watch, session => {
								friends.current = Option.some(session)
							})
						),
						Effect.scoped,
						Effect.ignoreCause({log: 'Warn', message: 'Friends transport stopped'})
					)
				)
			},
			opening,
			screen,
			watch
		}),
		cause =>
			Effect.sync(() => {
				opening.fault(Cause.pretty(cause))
				watch.fails(cause)
			})
	)
}).pipe(
	// The watch tells what matters; a span for each inner step would only hide it.
	Effect.withTracerEnabled(false),
	Effect.tapCause(cause =>
		Effect.andThen(
			Effect.logError('Signal startup failed', cause),
			Effect.sync(() => {
				const cover = document.getElementById('cover')
				if (Predicate.isNull(cover) || Predicate.isUndefined(cover.dataset['rest'])) {
					document.body.classList.add('failed')
				}
			})
		)
	),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.provide(layerWebTelemetry('@deslop/signal')),
	Layer.launch,
	Effect.runFork
)
