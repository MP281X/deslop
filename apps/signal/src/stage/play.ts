// What plays on the page: one open world at a time, until the Collector falls.
import {Effect, FiberSet, MutableRef, Stream, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import {Show} from './show.ts'
import type {Page} from './show.ts'
import {keepStill, openStage} from './stage.ts'

import {openFoundry} from '#foundry/open.ts'
import type {World} from '#room/world.ts'

const playWorld = Effect.fnUntraced(function* (page: Page) {
	const world: World = page.room.world
	const isOpen = MutableRef.make(false)
	yield* pipe(
		Effect.sync(() => {
			page.room.wait()
		}),
		Effect.andThen(Effect.sleep('250 millis')),
		Effect.repeat({until: () => isOpen.current}),
		Effect.forkScoped
	)
	const stage = yield* openStage(page.screen, world.place)
	const drawing = yield* Effect.acquireRelease(openFoundry(stage), one =>
		Effect.sync(() => {
			one.dispose()
		})
	)
	const run = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
	const show = yield* Effect.acquireRelease(
		Effect.sync(
			() =>
				new Show({
					drawing,
					page,
					run: one => {
						run(one)
					},
					stage,
					world
				})
		),
		one =>
			Effect.sync(() => {
				one.dispose()
			})
	)
	yield* Effect.all([drawing.opened, show.ready], {concurrency: 'unbounded', discard: true})
	show.begin()
	MutableRef.set(isOpen, true)
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			show.draw(0)
			keepStill(stage)
		})
	)

	yield* pipe(drawing.sharpened, Effect.andThen(show.brushed), Effect.forkScoped)
	return yield* show.play
})

export function playWorlds(page: Page) {
	return page.room.changes().pipe(
		Stream.changes,
		Stream.switchMap(() => Stream.fromEffect(Effect.scoped(playWorld(page)))),
		Stream.runDrain
	)
}
