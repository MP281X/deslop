// Piece 1 entry: opening + sitting states, WebGPU renderer, first 40 m stretch and local running.
// Piece 2 (#lobby/friends.ts) loads dynamically right after the first picture.
import {Cause, Effect, FiberSet, Layer, MutableRef, Option, Predicate} from 'effect'

import {FetchHttpClient} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {layerWebTelemetry} from '@deslop/runtime/web/telemetry'

import {startOpening} from '#stage/opening.ts'
import {playGame} from '#stage/play.ts'
import type {FriendsSession} from '#stage/play.ts'
import {again, part, renewed} from '#stage/renew.ts'
import {Watch} from '#stage/watch.ts'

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
	const renew = renewed(new URL(import.meta.url).pathname)
	addEventListener('again', () => {
		runAsync(again)
	})
	function stops(cause: Cause.Cause<unknown>) {
		return Effect.sync(() => {
			opening.fault(Cause.pretty(cause))
			watch.fails(cause)
		})
	}

	return yield* Effect.tapCause(
		playGame({
			friends,
			onLand: land => {
				if (friendsRequested.current) return
				friendsRequested.current = true
				runAsync(
					part(() => import('#stage/friends.ts')).pipe(
						Effect.flatMap(mod =>
							mod.startFriends(land, watch, renew, session => {
								friends.current = Option.some(session)
							})
						),
						Effect.scoped,
						Effect.tapCause(stops),
						Effect.ignoreCause({log: 'Warn', message: 'Friends transport stopped'})
					)
				)
			},
			opening,
			renew,
			screen,
			watch
		}),
		stops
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
	// The page stays, and so does what tells Scope why it did not open.
	Effect.catchCause(() => Effect.never),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.provide(layerWebTelemetry('@deslop/signal')),
	Layer.launch,
	Effect.runFork
)
