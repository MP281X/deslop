import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Effect,
	Function,
	HashMap,
	Layer,
	MutableRef,
	Number,
	Option,
	Schema,
	Stream,
	Struct,
	Tuple
} from 'effect'

import {Digest} from 'effect/crypto'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- Which of two devices wins is decided by the save's own SQL statement.
import {SqlClient} from 'effect/sql'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {unsentWrites} from './screen.ts'
import {givenBack, recorded, stillUnsent, turnedAt, withUnsent} from './shared.ts'
import type {Unsent} from './shared.ts'

import {makeCatalogue} from '#chapters/catalogue.ts'
import {ChapterNumber, Position, ProgressPoint, ReadingSave, keyOf, readingAt} from '#chapters/contract.ts'
import {Chapters} from '#chapters/server.ts'
import {PlannedTurn, SavedChapters, placesOf, readTime} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'

const key = keyOf({number: ChapterNumber.make(240), series: 'manga'})

function at(page: number, options: {readonly done: boolean}) {
	return Position.make({done: options.done, page})
}

function point(reading: Position, readAt: number) {
	return ProgressPoint.make({key, readAt: DateTime.makeUnsafe(readAt), reading})
}

const LAST_SEEN = placesOf([point(at(1, {done: false}), 4)])

// Turns pages on one device, each over what it shows.
function read(
	unsent: Unsent,
	places: Places,
	pages: readonly number[],
	options: {readonly finish?: boolean; readonly now?: number} = {}
) {
	return Array.reduce(pages, unsent, (kept, page) => {
		const shown = withUnsent(places, stillUnsent(kept, Option.some(places)))
		const turn = PlannedTurn.make({finish: options.finish ?? false, key, over: readTime(shown, key), page, pages: 6})
		return recorded(kept, shown, turn, turnedAt(shown, DateTime.makeUnsafe(options.now ?? 100)))
	})
}

// The real storage, with one chapter of six pages standing at the given place.
const serverAt = Effect.fnUntraced(function* (given: Option.Option<ProgressPoint>) {
	const sql = yield* SqlClient.SqlClient
	yield* sql`DELETE FROM reading`
	yield* sql`DELETE FROM chapters`
	yield* sql`INSERT INTO chapters (series, number, title, pages, source) VALUES ('manga', 240, '', '["1","2","3","4","5","6"]', '')`
	const server = yield* makeCatalogue
	if (Option.isSome(given)) {
		assert.isTrue(yield* server.write(ReadingSave.make(Struct.assign(given.value, {over: []}))))
	}
	const places = Effect.map(Stream.runHead(server.progress), found => placesOf(Option.getOrElse(found, () => [])))
	return {
		places,
		reading: Effect.map(places, found => Option.getOrUndefined(readingAt(found, key))),
		write: server.write
	}
})

const deviceWith = Effect.fnUntraced(function* (
	unsent: Unsent,
	write: (save: ReadingSave) => Effect.Effect<boolean, unknown>
) {
	const registry = yield* AtomRegistry.AtomRegistry
	const unsentAtom = Atom.keepAlive(Atom.make(unsent))
	return {
		registry,
		send: unsentWrites(registry, {active: Function.constTrue, recheck: Function.constVoid}, unsentAtom, write)(0),
		unsent: Effect.sync(() => registry.get(unsentAtom)),
		unsentAtom
	}
})

// A database made by the migrations the server runs.
const layer = Layer.mergeAll(
	AtomRegistry.layer,
	Layer.provideMerge(Chapters.migrations, layerMemoryStore),
	Digest.layerWebCrypto
)

it('keeps one place for each chapter, still finished after turning back, and leaves a finished one as it is', () => {
	const unsent = read(HashMap.empty(), LAST_SEEN, [4, 5, 2])
	assert.strictEqual(HashMap.size(unsent), 1)
	assert.deepStrictEqual(readingAt(withUnsent(LAST_SEEN, unsent), key), Option.some(at(2, {done: true})))
	const finished = placesOf([point(at(5, {done: true}), 4)])
	assert.isTrue(HashMap.isEmpty(read(HashMap.empty(), finished, [5], {finish: true})))
	assert.deepStrictEqual(
		DateTime.toEpochMillis(turnedAt(placesOf([point(at(1, {done: false}), 5000)]), DateTime.makeUnsafe(1))),
		5002
	)
})

it.effect(
	'keeps an unsent place through a saved copy',
	Effect.fnUntraced(function* () {
		const Json = Schema.fromJsonString(SavedChapters)
		const unsent = Array.fromIterable(HashMap.values(read(HashMap.empty(), LAST_SEEN, [5])))
		const copy = SavedChapters.make({catalogue: Option.none(), manifests: [], progress: Option.none(), unsent})
		assert.deepStrictEqual(yield* Effect.flatMap(Schema.encodeEffect(Json)(copy), Schema.decodeEffect(Json)), copy)
	})
)

it.layer(layer)(test => {
	test.effect.each([
		{expected: at(3, {done: false}), name: 'the server stands where it was', now: point(at(1, {done: false}), 4)},
		{expected: at(4, {done: false}), name: 'the web read on', now: point(at(4, {done: false}), 5)},
		{expected: at(0, {done: false}), name: 'the web went back', now: point(at(0, {done: false}), 5)},
		{expected: at(1, {done: true}), name: 'the web finished it on the same page', now: point(at(1, {done: true}), 5)},
		{expected: at(1, {done: false}), name: 'the web moved it there and back', now: point(at(1, {done: false}), 6)}
	])(
		'sends page 4 read offline over page 2 when $name',
		Effect.fnUntraced(function* (given) {
			const server = yield* serverAt(Option.some(given.now))
			const device = yield* deviceWith(read(HashMap.empty(), LAST_SEEN, [2, 3]), server.write)
			assert.isTrue(yield* device.send)
			assert.deepStrictEqual(yield* server.reading, given.expected)
			assert.isTrue(HashMap.isEmpty(stillUnsent(yield* device.unsent, Option.some(yield* server.places))))
		})
	)

	test.effect(
		'takes the first page of a chapter never read, and its last for a place on a page that a repair left out',
		Effect.fnUntraced(function* () {
			const server = yield* serverAt(Option.none())
			assert.isTrue(yield* (yield* deviceWith(read(HashMap.empty(), HashMap.empty(), [0]), server.write)).send)
			assert.deepStrictEqual(yield* server.reading, at(0, {done: false}))
			const beyond = ReadingSave.make(
				Struct.assign(point(at(6, {done: true}), 200), {over: [readTime(yield* server.places, key)]})
			)
			assert.isTrue(yield* server.write(beyond))
			assert.deepStrictEqual(yield* server.reading, at(5, {done: true}))
		})
	)

	test.effect(
		'recognises its own page when the answer was lost, and sends the ones read after it',
		Effect.fnUntraced(function* () {
			const server = yield* serverAt(Option.some(point(at(1, {done: false}), 4)))
			const answers = MutableRef.make(false)
			const device = yield* deviceWith(
				read(HashMap.empty(), LAST_SEEN, [2]),
				Effect.fnUntraced(function* (save) {
					const taken = yield* server.write(save)
					if (!MutableRef.getAndSet(answers, true)) return yield* Effect.fail('dropped' as const)
					return taken
				})
			)
			assert.isFalse(yield* device.send)
			assert.deepStrictEqual(yield* server.reading, at(2, {done: false}))
			// The same page alone arrives again and changes nothing; the later ones go on from it.
			assert.isTrue(yield* device.send)
			device.registry.set(device.unsentAtom, read(yield* device.unsent, LAST_SEEN, [3, 5]))
			assert.isTrue(yield* device.send)
			assert.deepStrictEqual(yield* server.reading, at(5, {done: true}))
		})
	)

	test.effect(
		'leaves the web’s place alone when it moved on after an answer was lost',
		Effect.fnUntraced(function* () {
			const server = yield* serverAt(Option.some(point(at(1, {done: false}), 4)))
			const unsent = read(HashMap.empty(), LAST_SEEN, [2])
			yield* (yield* deviceWith(unsent, server.write)).send
			const web = read(HashMap.empty(), yield* server.places, [0])
			yield* (yield* deviceWith(web, server.write)).send
			const device = yield* deviceWith(unsent, server.write)
			yield* device.send
			assert.deepStrictEqual(yield* server.reading, at(0, {done: false}))
			assert.isTrue(HashMap.isEmpty(yield* device.unsent))
		})
	)

	test.effect(
		'leaves a chapter another reader finished alone when both clocks were behind the place they read on from',
		Effect.fnUntraced(function* () {
			const noon = placesOf([point(at(2, {done: false}), 50_000)])
			const server = yield* serverAt(HashMap.get(noon, key))
			const offline = read(HashMap.empty(), noon, [3], {now: 24_310})
			yield* (yield* deviceWith(read(HashMap.empty(), noon, [5], {now: 38_920}), server.write)).send
			const queued = read(offline, noon, [4], {now: 27_640})
			const device = yield* deviceWith(stillUnsent(queued, Option.some(yield* server.places)), server.write)
			assert.isTrue(yield* device.send)
			assert.deepStrictEqual(yield* server.reading, at(5, {done: true}))
		})
	)

	test.effect(
		'keeps a page turned while an older one was refused',
		Effect.fnUntraced(function* () {
			const moved = placesOf([point(at(2, {done: false}), 50)])
			const server = yield* serverAt(HashMap.get(moved, key))
			const outdated = read(HashMap.empty(), LAST_SEEN, [5])
			const device = yield* deviceWith(outdated, server.write)
			const newer = read(stillUnsent(outdated, Option.some(moved)), moved, [3], {now: 200})
			yield* unsentWrites(
				device.registry,
				{active: Function.constTrue, recheck: Function.constVoid},
				device.unsentAtom,
				Effect.fnUntraced(function* (save) {
					const taken = yield* server.write(save)
					device.registry.set(device.unsentAtom, newer)
					return taken
				})
			)(0)
			yield* device.send
			assert.deepStrictEqual(yield* server.reading, at(3, {done: false}))
		})
	)

	test.effect(
		'leaves the next reader’s places alone when an answer comes after they signed in',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const signedIn = MutableRef.make(true)
			const other = keyOf({number: ChapterNumber.make(241), series: 'manga'})
			const kept = read(HashMap.empty(), LAST_SEEN, [3])
			const unsentAtom = Atom.keepAlive(
				Atom.make(
					HashMap.set(
						kept,
						other,
						ReadingSave.make({key: other, over: [], readAt: DateTime.makeUnsafe(200), reading: at(2, {done: false})})
					)
				)
			)
			const next = read(HashMap.empty(), HashMap.empty(), [1])
			const sent = MutableRef.make(0)
			yield* unsentWrites(
				registry,
				{active: () => MutableRef.get(signedIn), recheck: Function.constVoid},
				unsentAtom,
				Effect.fnUntraced(function* () {
					MutableRef.update(sent, Number.increment)
					MutableRef.set(signedIn, false)
					registry.set(unsentAtom, next)
					return yield* Effect.succeed(false)
				})
			)(0)
			assert.strictEqual(registry.get(unsentAtom), next)
			assert.strictEqual(MutableRef.get(sent), 1)
		})
	)

	test.effect(
		'sends the chapters in the order they were read',
		Effect.fnUntraced(function* () {
			const saves = Array.map([3000, 1000, 2000], (time, index) =>
				ReadingSave.make({
					key: keyOf({number: ChapterNumber.make(index), series: 'manga'}),
					over: [],
					readAt: DateTime.makeUnsafe(time),
					reading: at(2, {done: false})
				})
			)
			const sent = MutableRef.make(Array.empty<number>())
			yield* (yield* deviceWith(
				HashMap.fromIterable(Array.map(saves, save => Tuple.make(save.key, save))),
				Effect.fnUntraced(function* (save) {
					MutableRef.update(sent, Array.append<number>(save.key.number))
					return yield* Effect.succeed(true)
				})
			)).send
			assert.deepStrictEqual(MutableRef.get(sent), [1, 2, 0])
		})
	)
})

function letIn(id: UserId, generation: number) {
	return {
		account: AsyncResult.success(Account.make({id, name: 'Reader', signOut: true})),
		generation,
		outside: false,
		unsent: HashMap.empty()
	}
}

it('places read off the tailnet go back to the person who read them, and to nobody else', () => {
	const unsent = read(HashMap.empty(), LAST_SEEN, [5])
	const reader = UserId.make('github:1')
	const start = {generation: 0, owner: Option.some(reader), unsent: HashMap.empty()}
	const [left] = givenBack(start, {account: AsyncResult.initial(), generation: 0, outside: true, unsent})
	const [signingIn] = givenBack(left, {
		account: AsyncResult.initial(),
		generation: 1,
		outside: false,
		unsent: HashMap.empty()
	})
	assert.deepStrictEqual(givenBack(signingIn, letIn(reader, 1))[1], [unsent])
	assert.deepStrictEqual(givenBack(signingIn, letIn(UserId.make('github:2'), 1))[1], [])
	// Back on the tailnet the sign-in never changed, so they are still there.
	assert.deepStrictEqual(givenBack(left, letIn(reader, 0))[1], [])
})
