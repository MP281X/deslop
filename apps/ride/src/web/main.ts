import {Effect, Layer, Option, Predicate, Random, Stream, String} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'

import {showPublicWeb} from '@deslop/components/web/page'
import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import {Play} from '#game/play.ts'
import {Menu} from '#menu/view.ts'
import {loadFigures} from '#rig/figures.ts'
import {RideClient, Room} from '#room/client.ts'

// Where the page keeps its ride while it is opened anew. Another name when what is played today changes: a kept ride would go on with the old choice for everybody.
const KEPT = 'ride with gifts'

// The server may be another version by now, with another page: then this one opens anew and goes on with its ride.
const renew = fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds').pipe(
	Effect.map(page => {
		if (!String.includes(page, new URL(import.meta.url).pathname)) location.reload()
	}),
	Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
)

Effect.gen(function* () {
	const canvas = document.querySelector('canvas')
	const thumb = document.getElementById('thumb')
	const root = document.getElementById('root')
	if (Predicate.isNull(canvas) || Predicate.isNull(thumb) || Predicate.isNull(root)) {
		return yield* Effect.die('Ride has no page to play on')
	}
	const isStill = String.includes(location.search, 'still')
	const clay = yield* loadFigures()
	// Taken, so a copy of this tab does not ride on the same seat.
	const kept = Option.fromNullishOr(sessionStorage.getItem(KEPT))
	sessionStorage.removeItem(KEPT)
	const room = yield* Room.make(clay, yield* isStill ? Effect.succeed(4711) : Random.nextInt, kept)
	document.addEventListener('visibilitychange', () => {
		sessionStorage.removeItem(KEPT)
		if (document.hidden) {
			Option.map(room.keep(), ride => {
				sessionStorage.setItem(KEPT, ride)
			})
		}
	})
	const play = new Play(room, {body: document.body, canvas, thumb}, clay)
	yield* Layer.build(
		showPublicWeb(
			elements =>
				Menu(elements, {
					changes: () => room.changes(),
					touch: change => {
						room.touch(change)
					},
					you: () => room.world.mine.place
				}),
			root,
			Option.none()
		)
	)
	if (isStill) {
		yield* Effect.map(
			Effect.promise(() => import('#game/still.ts')),
			still => {
				still.holdStill(room, play)
			}
		)
		return
	}
	// Another app may take the graphics chip away. Soon after opening it would only happen again; later the page opens anew once it is looked at.
	const early = performance.now() + 8000
	canvas.addEventListener('webglcontextlost', () => {
		if (performance.now() < early) {
			document.body.classList.add('failed')
		} else if (document.hidden) {
			document.addEventListener('visibilitychange', () => {
				location.reload()
			})
		} else {
			location.reload()
		}
	})
	play.listen()
	play.start()
	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes
	)
	yield* room.play(RideClient.layer, isSeen, renew)
}).pipe(
	Effect.tapCause(() =>
		Effect.sync(() => {
			document.body.classList.add('failed')
		})
	),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.launch,
	Effect.runFork
)
