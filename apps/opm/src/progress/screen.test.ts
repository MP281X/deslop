import {assert, it} from '@effect/vitest'

import {
	Number,
	Struct,
	Array,
	DateTime,
	Deferred,
	Effect,
	Fiber,
	Function,
	HashMap,
	MutableRef,
	Option,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {progressWrites} from './screen.ts'

import {
	ChapterEntry,
	ProgressPoint,
	ProgressVersion,
	ChapterIdentity,
	ChapterNumber,
	Position,
	ReadingError,
	ReadingIntent,
	ReadingWrite,
	keyOf
} from '#chapters/contract.ts'
import {Place, Progress, PlannedSave, PlaceState, pendingPlaces} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'
import {indexLibrary, libraryRows, markTurn} from '#library/screen.ts'

const chapter = ChapterIdentity.make({number: ChapterNumber.make(240), series: 'manga'})
const key = keyOf(chapter)
function request(page: number, version: number) {
	return {
		generation: 0,
		readerVisit: 1,
		updates: [
			PlannedSave.make({
				base: ProgressVersion.make({epoch: 'a', version}),
				intent: ReadingIntent.cases.Turn.make({chapter, page}),
				pages: 10
			})
		]
	} satisfies {generation: number; readerVisit: number; updates: PlannedSave[]}
}

function stateOf(registry: AtomRegistry.AtomRegistry, placesAtom: Atom.Atom<Places>) {
	return pipe(
		registry.get(placesAtom),
		HashMap.get(key),
		Option.map(place => place.state._tag)
	)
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
					const page = ReadingIntent.isAnyOf(['Turn'])(update.intent) ? update.intent.page : 0
					MutableRef.update(bases, Array.append(update.base.version))
					if (page <= 2) {
						yield* Deferred.succeed(Option.getOrThrow(Array.get(started, Number.decrement(page))), undefined)
						yield* Deferred.await(Option.getOrThrow(Array.get(releases, Number.decrement(page))))
					}
					return ReadingWrite.cases.Saved.make({base: ProgressVersion.make({epoch: 'a', version: page})})
				})
			)
			const first = yield* Effect.forkChild(save(request(1, 0)))
			yield* Deferred.await(Option.getOrThrow(Array.head(started)))
			const second = yield* Effect.forkChild(save(request(2, 0)), {startImmediately: true})
			yield* Deferred.succeed(Option.getOrThrow(Array.head(releases)), undefined)
			yield* Deferred.await(Option.getOrThrow(Array.last(started)))
			const third = yield* Effect.forkChild(save(request(3, 1)), {startImmediately: true})
			const intent = pipe(
				pendingPlaces(
					registry.get(placesAtom),
					Option.some(
						Progress.make({
							epoch: 'a',
							positions: HashMap.make([
								key,
								ProgressPoint.make({key, reading: Option.some(Position.make({done: false, page: 2})), version: 2})
							]),
							version: 2
						})
					)
				),
				HashMap.get(key),
				Option.getOrThrow
			).intent
			assert.isTrue(ReadingIntent.isAnyOf(['Turn'])(intent) && intent.page === 3)
			yield* Deferred.succeed(Option.getOrThrow(Array.last(releases)), undefined)
			yield* Fiber.joinAll([first, second, third])
			yield* save(request(8, 7))
			assert.deepStrictEqual(MutableRef.get(bases), [0, 1, 2, 7])
			assert.deepStrictEqual(stateOf(registry, placesAtom), Option.some('Saved'))
		})
	)

	test.effect(
		'sends a failed last page once and leaves the chapter as committed once the reader goes back',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const placesAtom = Atom.keepAlive(Atom.make<Places>(HashMap.empty()))
			const progress = Progress.make({
				epoch: 'a',
				positions: HashMap.make([
					key,
					ProgressPoint.make({key, reading: Option.some(Position.make({done: false, page: 8})), version: 3})
				]),
				version: 3
			}) satisfies Progress
			const progressAtom = Atom.keepAlive(Atom.make(AsyncResult.success(progress)))
			const sent = MutableRef.make(0)
			const save = progressWrites(
				registry,
				{active: Function.constTrue, recheck: Function.constVoid},
				placesAtom,
				progressAtom,
				() => {
					MutableRef.increment(sent)
					return Effect.fail(ReadingError.make({message: 'Offline'}))
				}
			)
			const library = indexLibrary([
				ChapterEntry.make(
					Struct.assign(chapter, {cover: Option.none(), pageCount: 10, postedAt: Option.none(), title: ''})
				)
			])
			function row(places: Places) {
				const selection = {canMark: true, places, positions: progress.positions}
				return Option.getOrThrow(Array.head(libraryRows(library, 'manga', DateTime.makeUnsafe(0), selection)))
			}
			const last = request(9, 3)
			const saving = HashMap.make([
				key,
				Place.make(
					Struct.assign(Option.getOrThrow(Array.head(last.updates)), {
						readerVisit: 1,
						sequence: 1,
						state: PlaceState.cases.Saving.make({})
					})
				)
			])
			assert.isFalse(row(saving).muted)
			assert.isTrue(row(saving).mark?.disabled)
			assert.isUndefined(markTurn(library, saving, progress, {done: true, key}))
			assert.isUndefined(markTurn(library, saving, progress, {done: false, key}))

			yield* save(last)
			assert.strictEqual(MutableRef.get(sent), 1)
			const failed = registry.get(placesAtom)
			assert.deepStrictEqual(stateOf(registry, placesAtom), Option.some('Failed'))
			assert.isFalse(row(failed).muted)
			assert.deepStrictEqual(row(failed).progress?.line, 'Page 9 of 10')

			// A restarted server keeps the unsent intent and its problem, never sends it again by itself.
			const restarted = Progress.make(Struct.assign(progress, {epoch: 'b', version: 0}))
			assert.strictEqual(HashMap.size(pendingPlaces(failed, Option.some(restarted))), 1)
			assert.strictEqual(MutableRef.get(sent), 1)
			// Once the committed place agrees, the failure has nothing left to say.
			const landed = Progress.make(
				Struct.assign(restarted, {
					positions: HashMap.make([
						key,
						ProgressPoint.make({key, reading: Option.some(Position.make({done: true, page: 9})), version: 1})
					])
				})
			)
			assert.isTrue(HashMap.isEmpty(pendingPlaces(failed, Option.some(landed))))
		})
	)
})
