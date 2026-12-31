import {Cause, Effect, FiberSet, Layer, MutableRef, Option, Predicate} from 'effect'

import {FetchHttpClient} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {layerWebTelemetry} from '@deslop/runtime/web/telemetry'

import {startOpening} from '#stage/opening.ts'
import {playGame} from '#stage/play.ts'
import type {FriendsSession} from '#stage/play.ts'
import {again, part, renewed} from '#stage/renew.ts'
import {LINE, Retries, takeTurn} from '#stage/retries.ts'
import {Watch} from '#stage/watch.ts'
import {SIGNS} from '#stretch/signs.ts'

Effect.gen(function* () {
	const watch = yield* Watch.make
	watch.opens('start')
	const opening = yield* startOpening()
	addEventListener('error', event => {
		// One of a worker comes here without its cause. Whoever made the worker has heard it too, and makes another.
		if (Predicate.isNotNullish(event.error)) opening.fault(event.message)
		watch.fault(Cause.die(event.error ?? event.message))
	})
	addEventListener('unhandledrejection', event => {
		opening.fault(`${event.reason}`)
		watch.fault(Cause.die(event.reason))
	})
	const screen = document.getElementById('screen')
	if (Predicate.isNull(screen)) return yield* Effect.die('Signal has no page to play on')

	const friends = MutableRef.make(Option.none<FriendsSession>())
	const runAsync = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
	const renew = renewed(new URL(import.meta.url).pathname)
	addEventListener('again', () => {
		runAsync(again)
	})

	const joined = MutableRef.make(false)
	// The line itself is opened anew by the lobby. This is for a page that could not load what opens it.
	const retries = new Retries(LINE)

	return yield* Effect.tapCause(
		playGame({
			friends,
			onLand: land => {
				if (joined.current) return
				joined.current = true
				runAsync(
					part(() => import('#stage/friends.ts')).pipe(
						Effect.flatMap(program =>
							program.startFriends(land, watch, renew, session => {
								MutableRef.increment(SIGNS)
								friends.current = Option.some(session)
								opening.recovering({full: false, line: true, lost: false})
							})
						),
						Effect.scoped,
						Effect.catchCause(cause => {
							friends.current = Option.none()
							watch.lobbyRetry('transport_failed')
							opening.recovering({full: false, line: true, lost: true})
							return Effect.logWarning('Friends transport failed, retrying', Cause.pretty(cause))
						}),
						Effect.andThen(Effect.suspend(() => takeTurn(retries, renew))),
						Effect.forever
					)
				)
			},
			opening,
			renew,
			screen,
			watch
		}),
		cause =>
			Effect.sync(() => {
				opening.ends(Cause.pretty(cause))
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
	// The page stays, and so does what tells Scope why it did not open.
	Effect.catchCause(() => Effect.never),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.provide(layerWebTelemetry('@deslop/signal')),
	Layer.launch,
	Effect.runFork
)
