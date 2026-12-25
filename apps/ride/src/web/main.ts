import {Effect, Layer, Option, Predicate, Random, String} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {showPublicWeb} from '@deslop/components/web/page'

import {Play} from '#game/play.ts'
import {Menu} from '#menu/view.ts'
import {loadFigures} from '#rig/figures.ts'
import {RideClient, Room} from '#room/client.ts'

Effect.gen(function* () {
	const canvas = document.querySelector('canvas')
	const thumb = document.getElementById('thumb')
	const root = document.getElementById('root')
	if (Predicate.isNull(canvas) || Predicate.isNull(thumb) || Predicate.isNull(root)) {
		return yield* Effect.die('Ride has no page to play on')
	}
	const isStill = String.includes(location.search, 'still')
	const clay = yield* loadFigures()
	const room = yield* Room.make(clay, yield* isStill ? Effect.succeed(4711) : Random.nextInt)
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
	yield* room.play()
}).pipe(
	Effect.tapCause(() =>
		Effect.sync(() => {
			document.body.classList.add('failed')
		})
	),
	Layer.effectDiscard,
	Layer.provide(Layer.mergeAll(RideClient.layer, FetchHttpClient.layer)),
	Layer.launch,
	Effect.runFork
)
