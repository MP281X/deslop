import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, Function, HashMap, MutableRef, Option} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {progressWrites} from './screen.ts'

import {ChapterNumber, ReadingWrite, keyOf} from '#chapters/contract.ts'
import type {ReadingTurn} from '#chapters/contract.ts'
import {pendingPlaces} from '#chapters/shared.ts'
import type {Places, Progress} from '#chapters/shared.ts'

const chapter = {number: ChapterNumber.make(240), series: 'manga'} as const
const key = keyOf(chapter)
function request(page: number, version: number) {
	return {
		generation: 0,
		readerVisit: 1,
		updates: [{base: {epoch: 'a', version}, mark: Option.none(), position: {...chapter, done: false, page}}]
	} satisfies {generation: number; readerVisit: number; updates: ReadingTurn[]}
}

it.layer(AtomRegistry.layer)(test => {
	test.effect(
		'keeps the newest pending page through earlier acknowledgements and advances only over its own saves',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const placesAtom = Atom.keepAlive(Atom.make<Places>(HashMap.empty()))
			const progressAtom = Atom.keepAlive(Atom.make(AsyncResult.initial<Progress>()))
			const releases = yield* Effect.forEach([1, 2], () => Deferred.make<void>(), {concurrency: 1})
			const started = yield* Effect.forEach([1, 2], () => Deferred.make<void>(), {concurrency: 1})
			const bases = MutableRef.make<number[]>([])
			const save = progressWrites(
				registry,
				{active: Function.constTrue, recheck: Function.constVoid},
				placesAtom,
				progressAtom,
				Effect.fnUntraced(function* (update) {
					const page: number = update.position.page
					MutableRef.update(bases, Array.append(update.base.version))
					if (page <= 2) {
						yield* Deferred.succeed(Option.getOrThrow(Array.get(started, page - 1)), undefined)
						yield* Deferred.await(Option.getOrThrow(Array.get(releases, page - 1)))
					}
					return ReadingWrite.cases.Saved.make({base: {epoch: 'a', version: page}})
				})
			)
			const first = yield* Effect.forkChild(save(request(1, 0)))
			yield* Deferred.await(Option.getOrThrow(Array.head(started)))
			const second = yield* Effect.forkChild(save(request(2, 0)), {startImmediately: true})
			yield* Deferred.succeed(Option.getOrThrow(Array.head(releases)), undefined)
			yield* Deferred.await(Option.getOrThrow(Array.last(started)))
			const third = yield* Effect.forkChild(save(request(3, 1)), {startImmediately: true})
			const position = {...chapter, done: false, page: 2}
			const visible = pendingPlaces(
				registry.get(placesAtom),
				Option.some({epoch: 'a', positions: HashMap.make([key, {position, version: 2}]), version: 2})
			)
			assert.strictEqual(Option.getOrThrow(HashMap.get(visible, key)).position.page, 3)
			yield* Deferred.succeed(Option.getOrThrow(Array.last(releases)), undefined)
			yield* Fiber.joinAll([first, second, third])
			yield* save(request(8, 7))
			assert.deepStrictEqual(MutableRef.get(bases), [0, 1, 2, 7])
			assert.isFalse(Option.getOrThrow(HashMap.get(registry.get(placesAtom), key)).saving)
		})
	)
})
