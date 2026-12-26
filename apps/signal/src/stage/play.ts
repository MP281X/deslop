// What plays on the page: one open world at a time, until somebody picks another.
import {Effect, FiberSet, Match, MutableRef, Stream, Struct, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import {Show} from './show.ts'
import type {Page} from './show.ts'
import {keepStill, openStage} from './stage.ts'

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
	const drawing = yield* Effect.acquireRelease(
		Match.value(world.choice).pipe(
			Match.when('foundry', () =>
				Effect.flatMap(
					Effect.promise(() => import('#foundry/open.ts')),
					one => one.openFoundry(stage)
				)
			),
			Match.when('harbour', () =>
				Effect.flatMap(
					Effect.promise(() => import('#harbour/open.ts')),
					one => one.openHarbour(stage)
				)
			),
			Match.when('garden', () =>
				Effect.flatMap(
					Effect.promise(() => import('#garden/open.ts')),
					one => one.openGarden(stage)
				)
			),
			Match.exhaustive
		),
		one =>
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
	yield* page.offer(drawing.styles)
	yield* pipe(drawing.sharpened, Effect.andThen(show.brushed), Effect.forkScoped)
	return yield* show.play
})

export function playWorlds(page: Page) {
	return page.room.changes().pipe(
		Stream.map(Struct.get('world')),
		Stream.changes,
		Stream.switchMap(() => Stream.fromEffect(Effect.scoped(playWorld(page)))),
		Stream.runDrain
	)
}
