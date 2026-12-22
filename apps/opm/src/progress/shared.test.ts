import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Equal,
	Fiber,
	Function,
	HashMap,
	MutableRef,
	Number,
	Option,
	Result,
	Schema,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'

import {WriteError} from '@deslop/runtime/client/protocol'

import {unsentWrites} from './screen.ts'
import {isSettled, manifestWithUnsent, reconciled, recorded, turnedAt, withUnsent} from './shared.ts'
import type {UnsentPlaces} from './shared.ts'

import {
	ChapterIdentity,
	ChapterNumber,
	Manifest,
	Position,
	ProgressPoint,
	ProgressVersion,
	ReadingChapter,
	ReadingIntent,
	ReadingWrite,
	keyOf,
	readingAt
} from '#chapters/contract.ts'
import type {ReadingSave} from '#chapters/contract.ts'
import {PlannedSave, Progress, SavedChapters, Unsent, baseOf} from '#chapters/shared.ts'

const PAGES = 6
const chapter = ChapterIdentity.make({number: ChapterNumber.make(240), series: 'manga'})
const key = keyOf(chapter)
type Server = {epoch: string; reading: Option.Option<Position>; version: number}

function at(page: number, options: {readonly done: boolean}) {
	return Option.some(Position.make({done: options.done, page})) satisfies Option.Option<Position>
}

function progressOf(server: Server) {
	return Progress.make({
		epoch: server.epoch,
		positions: HashMap.make([key, ProgressPoint.make({key, reading: server.reading, version: server.version})]),
		version: server.version
	}) satisfies Progress
}

const READ_AT = DateTime.makeUnsafe(1000)

// Turns pages on the phone, each over what it last heard from the server.
function read(places: UnsentPlaces, last: Server, pages: readonly number[]) {
	return Array.reduce(pages, places, (kept, page) =>
		recorded(
			kept,
			PlannedSave.make({
				base: ProgressVersion.make(last),
				intent: ReadingIntent.cases.Turn.make({chapter, page}),
				pages: PAGES,
				seen: last.reading
			}),
			READ_AT
		)
	)
}

// The page list the server answers with, read at the place the phone opens it.
function openedAt(places: UnsentPlaces, server: Server) {
	const listed = ReadingChapter.make({
		base: ProgressVersion.make(server),
		number: chapter.number,
		pages: ['1', '2', '3', '4', '5', '6'],
		reading: server.reading,
		series: chapter.series
	}) satisfies ReadingChapter
	const manifest = manifestWithUnsent(places)(
		Manifest.cases.Selected.make({chapter: listed, key, revision: Option.none()})
	)
	return Manifest.isAnyOf(['Selected'])(manifest) ? manifest.chapter.reading : Option.none()
}

// The server's own check: a save counts only over the version it stands at.
function commit(server: MutableRef.MutableRef<Server>, save: ReadingSave) {
	const before = MutableRef.get(server)
	if (!Equal.equals(save.base, ProgressVersion.make(before))) {
		return ReadingWrite.cases.Stale.make({base: ProgressVersion.make(before), reading: before.reading})
	}
	const reading = Result.getOrThrow(Position.commit(save.intent, PAGES, before.reading))
	MutableRef.set(server, {...before, reading, version: Number.increment(before.version)})
	return ReadingWrite.cases.Saved.make({base: ProgressVersion.make(MutableRef.get(server))})
}

const LAST_SEEN: Server = {epoch: 'a', reading: at(1, {done: false}), version: 4}
const LOST = WriteError.make({cause: 'dropped', message: 'No answer', outcome: 'uncertain'})

// Sends what the phone kept to a server that stands somewhere by now. A dropped answer reaches the server but never comes back.
const sentTo = Effect.fnUntraced(function* (
	places: UnsentPlaces,
	now: Server,
	options: {readonly drops?: number} = {}
) {
	const registry = yield* AtomRegistry.AtomRegistry
	const unsentAtom = Atom.keepAlive(Atom.make(places))
	const server = MutableRef.make(now)
	const left = MutableRef.make(options.drops ?? 0)
	const send = unsentWrites(
		registry,
		{active: Function.constTrue, recheck: Function.constVoid},
		unsentAtom,
		Effect.fnUntraced(function* (save) {
			const answer = commit(server, save)
			if (MutableRef.getAndUpdate(left, Number.decrement) > 0) return yield* LOST
			return answer
		})
	)
	return {places: Effect.sync(() => registry.get(unsentAtom)), send: send(0), server, unsentAtom}
})

it('keeps one place for each chapter, still finished after turning back, and shows it over the server’s', () => {
	const places = read(HashMap.empty(), LAST_SEEN, [4, 5, 2])
	assert.strictEqual(HashMap.size(places), 1)
	const shown = withUnsent(progressOf(LAST_SEEN), places)
	assert.deepStrictEqual(readingAt(shown.positions, key), at(2, {done: true}))
	// The version stays the server's, so the next page is still read over what the phone last heard.
	assert.deepStrictEqual(baseOf(shown, key), ProgressVersion.make(LAST_SEEN))
	// Turned there and back, it stands where the server does, but was read later.
	assert.isFalse(HashMap.every(read(HashMap.empty(), LAST_SEEN, [2, 1]), isSettled))
	// Leaving a chapter already finished finishes it again, which changes nothing.
	const left = recorded(
		HashMap.empty(),
		PlannedSave.make({
			base: ProgressVersion.make(LAST_SEEN),
			intent: ReadingIntent.cases.Finish.make({chapter}),
			pages: PAGES,
			seen: at(5, {done: true})
		}),
		READ_AT
	)
	assert.isTrue(HashMap.every(left, isSettled))
})

it('counts a page turned now as read after everything shown, even on a phone whose clock is slow', () => {
	const other = keyOf({number: ChapterNumber.make(241), series: 'manga'})
	const shown = Progress.make({
		epoch: 'a',
		positions: HashMap.make([
			other,
			ProgressPoint.make({
				key: other,
				readAt: Option.some(DateTime.makeUnsafe(5000)),
				reading: at(1, {done: false}),
				version: 0
			})
		]),
		version: 0
	}) satisfies Progress
	assert.strictEqual(DateTime.toEpochMillis(turnedAt(shown, DateTime.makeUnsafe(9000))), 9000)
	assert.strictEqual(DateTime.toEpochMillis(turnedAt(shown, DateTime.makeUnsafe(1000))), 5001)
})

it.effect(
	'keeps an unsent place through a saved copy, and opens a copy from before there were any',
	Effect.fnUntraced(function* () {
		const Json = Schema.fromJsonString(SavedChapters)
		const places = read(HashMap.empty(), LAST_SEEN, [5])
		const copy = SavedChapters.make({
			catalogue: Option.none(),
			manifests: [],
			progress: Option.none(),
			unsent: Array.fromIterable(HashMap.values(places))
		})
		assert.deepStrictEqual(yield* Effect.flatMap(Schema.encodeEffect(Json)(copy), Schema.decodeEffect(Json)), copy)
		assert.deepStrictEqual((yield* Schema.decodeEffect(Json)('{"manifests":[]}')).unsent, [])
	})
)

it.layer(AtomRegistry.layer)(test => {
	test.effect.each([
		{expected: at(3, {done: false}), name: 'the server stands where it was', now: LAST_SEEN},
		{expected: at(3, {done: false}), name: 'the server restarted', now: {...LAST_SEEN, epoch: 'b', version: 0}},
		{
			expected: at(4, {done: false}),
			name: 'the web read on',
			now: {...LAST_SEEN, reading: at(4, {done: false}), version: 5}
		},
		{
			expected: at(0, {done: false}),
			name: 'the web went back',
			now: {...LAST_SEEN, reading: at(0, {done: false}), version: 5}
		},
		{
			expected: at(1, {done: true}),
			name: 'the web finished it on the same page',
			now: {epoch: 'b', reading: at(1, {done: true}), version: 0}
		},
		{expected: Option.none(), name: 'it was reset', now: {...LAST_SEEN, reading: Option.none(), version: 5}},
		{
			expected: Option.none(),
			name: 'it was reset before a restart',
			now: {epoch: 'b', reading: Option.none(), version: 0}
		},
		{expected: at(1, {done: false}), name: 'the web moved it there and back', now: {...LAST_SEEN, version: 6}}
	] satisfies {expected: Option.Option<Position>; name: string; now: Server}[])(
		'sends page 4 read offline over page 2 when $name',
		Effect.fnUntraced(function* (given) {
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2, 3]), given.now)
			yield* phone.send
			assert.deepStrictEqual(MutableRef.get(phone.server).reading, given.expected)
			// Taken or outdated, nothing is left to send.
			assert.isTrue(HashMap.every(yield* phone.places, isSettled))
		})
	)

	test.effect(
		'sends the chapters in the order they were read, each with when that was',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const places = HashMap.fromIterable(
				Array.map([3000, 1000, 2000], (readAt, index) => {
					const identity = ChapterIdentity.make({number: ChapterNumber.make(index), series: 'manga'})
					const turned = PlannedSave.make({
						base: ProgressVersion.make(LAST_SEEN),
						intent: ReadingIntent.cases.Turn.make({chapter: identity, page: 2}),
						pages: PAGES,
						seen: Option.none()
					})
					const place = recorded(HashMap.empty(), turned, DateTime.makeUnsafe(readAt))
					return Tuple.make(keyOf(identity), pipe(place, HashMap.get(keyOf(identity)), Option.getOrThrow))
				})
			)
			const sent = MutableRef.make(Array.empty<ReadingIntent>())
			yield* unsentWrites(
				registry,
				{active: Function.constTrue, recheck: Function.constVoid},
				Atom.keepAlive(Atom.make(places)),
				Effect.fnUntraced(function* (save) {
					MutableRef.update(sent, Array.append(save.intent))
					return yield* Effect.succeed(ReadingWrite.cases.Saved.make({base: save.base}))
				})
			)(0)
			assert.deepStrictEqual(
				MutableRef.get(sent),
				Array.map([1, 2, 0], number =>
					ReadingIntent.cases.Resume.make({
						chapter: ChapterIdentity.make({number: ChapterNumber.make(number), series: 'manga'}),
						done: false,
						page: 2,
						readAt: Option.some(DateTime.makeUnsafe([3000, 1000, 2000][number] ?? 0))
					})
				)
			)
		})
	)

	test.effect(
		'recognises its own page when the answer was lost, and sends the ones read after it',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2]), LAST_SEEN, {drops: 1})
			assert.isFalse(yield* phone.send)
			assert.deepStrictEqual(MutableRef.get(phone.server).reading, at(2, {done: false}))
			registry.set(phone.unsentAtom, read(yield* phone.places, LAST_SEEN, [3, 5]))
			yield* phone.send
			assert.deepStrictEqual(MutableRef.get(phone.server).reading, at(5, {done: true}))
			assert.isTrue(HashMap.every(yield* phone.places, isSettled))
		})
	)

	test.effect(
		'sends a page read again even where the server stands at it from before a restart',
		Effect.fnUntraced(function* () {
			// Turned there and back, and sent before the phone hears of the restart.
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2, 1]), {...LAST_SEEN, epoch: 'b', version: 0})
			yield* phone.send
			assert.strictEqual(MutableRef.get(phone.server).version, 1)
			assert.isTrue(HashMap.every(yield* phone.places, isSettled))
		})
	)

	test.effect(
		'sends nothing of one reader’s after another signed in, and leaves the other’s places alone',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const other = keyOf({number: ChapterNumber.make(241), series: 'manga'})
			const place = pipe(read(HashMap.empty(), LAST_SEEN, [3]), HashMap.get(key), Option.getOrThrow)
			const unsentAtom = Atom.keepAlive(
				Atom.make<UnsentPlaces>(HashMap.make([key, place], [other, Unsent.make(Struct.assign(place, {key: other}))]))
			)
			const signedIn = MutableRef.make(0)
			const sent = MutableRef.make(0)
			const leaving = yield* Deferred.make<void>()
			const answered = yield* Deferred.make<void>()
			const round = yield* Effect.forkChild(
				unsentWrites(
					registry,
					{active: generation => generation === MutableRef.get(signedIn), recheck: Function.constVoid},
					unsentAtom,
					Effect.fnUntraced(function* (save) {
						MutableRef.increment(sent)
						yield* Deferred.succeed(leaving, undefined)
						yield* Deferred.await(answered)
						return ReadingWrite.cases.Saved.make({base: save.base})
					})
				)(0),
				{startImmediately: true}
			)
			yield* Deferred.await(leaving)
			const bob = read(HashMap.empty(), {epoch: 'a', reading: Option.none(), version: 0}, [1])
			MutableRef.set(signedIn, 1)
			registry.set(unsentAtom, bob)
			yield* Deferred.succeed(answered, undefined)
			yield* Fiber.join(round)
			assert.strictEqual(MutableRef.get(sent), 1)
			assert.strictEqual(registry.get(unsentAtom), bob)
		})
	)

	test.effect(
		'leaves the web’s place alone when it moved on after an answer was lost',
		Effect.fnUntraced(function* () {
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2]), LAST_SEEN, {drops: 1})
			assert.isFalse(yield* phone.send)
			MutableRef.set(phone.server, {epoch: 'a', reading: at(0, {done: false}), version: 9})
			yield* phone.send
			assert.deepStrictEqual(MutableRef.get(phone.server).reading, at(0, {done: false}))
			assert.isTrue(HashMap.isEmpty(yield* phone.places))
		})
	)

	test.effect(
		'opens at the place kept until the server took it, then at whatever the server says since',
		Effect.fnUntraced(function* () {
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [4]), LAST_SEEN)
			assert.deepStrictEqual(openedAt(yield* phone.places, LAST_SEEN), at(4, {done: false}))
			yield* phone.send
			// A page list from before the save still opens at it; a later change or reset made elsewhere is never covered.
			assert.deepStrictEqual(openedAt(yield* phone.places, LAST_SEEN), at(4, {done: false}))
			assert.deepStrictEqual(
				openedAt(yield* phone.places, {...LAST_SEEN, reading: at(2, {done: false}), version: 6}),
				at(2, {done: false})
			)
			assert.deepStrictEqual(
				openedAt(yield* phone.places, {...LAST_SEEN, reading: Option.none(), version: 6}),
				Option.none()
			)
			// The next page, turned before the phone heard of its own save, goes on from it.
			yield* sentTo(read(yield* phone.places, LAST_SEEN, [5]), MutableRef.get(phone.server)).pipe(
				Effect.tap(next => next.send),
				Effect.map(next => assert.deepStrictEqual(MutableRef.get(next.server).reading, at(5, {done: true})))
			)
		})
	)

	test.effect(
		'goes on from its own page when the server restarts right after taking it',
		Effect.fnUntraced(function* () {
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2]), LAST_SEEN)
			yield* phone.send
			const restarted: Server = {epoch: 'b', reading: at(2, {done: false}), version: 0}
			// The page is turned before the phone hears of the restart, or after it.
			yield* Effect.forEach(
				[
					read(yield* phone.places, LAST_SEEN, [3]),
					read(reconciled(yield* phone.places, progressOf(restarted)), restarted, [3])
				],
				Effect.fnUntraced(function* (places) {
					const next = yield* sentTo(places, restarted)
					yield* next.send
					assert.deepStrictEqual(MutableRef.get(next.server).reading, at(3, {done: false}))
				}),
				{concurrency: 1, discard: true}
			)
		})
	)

	test.effect.each([
		{heard: Option.none<Position>(), name: 'reset, then read to the page the phone once sent', page: 1},
		{heard: at(2, {done: false}), name: 'moved away from the page the phone once sent, and back', page: 3}
	])(
		'lets the web win after a restart when the chapter was $name',
		Effect.fnUntraced(function* (given) {
			const phone = yield* sentTo(read(HashMap.empty(), LAST_SEEN, [2]), LAST_SEEN)
			yield* phone.send
			const heard: Server = {epoch: 'b', reading: given.heard, version: 1}
			const places = read(reconciled(yield* phone.places, progressOf(heard)), heard, [given.page])
			const next = yield* sentTo(places, {epoch: 'b', reading: at(2, {done: false}), version: 3})
			yield* next.send
			assert.deepStrictEqual(MutableRef.get(next.server).reading, at(2, {done: false}))
			assert.isTrue(HashMap.isEmpty(yield* next.places))
		})
	)

	test.effect(
		'drops an outdated place as soon as the live progress says so, and a late answer leaves the page turned since',
		Effect.fnUntraced(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const moved: Server = {...LAST_SEEN, reading: at(2, {done: false}), version: 5}
			const unsentAtom = Atom.keepAlive(Atom.make(read(HashMap.empty(), LAST_SEEN, [5])))
			const server = MutableRef.make(moved)
			const sends = MutableRef.make(0)
			yield* unsentWrites(
				registry,
				{active: Function.constTrue, recheck: Function.constVoid},
				unsentAtom,
				Effect.fnUntraced(function* (save) {
					const answer = commit(server, save)
					if (MutableRef.getAndIncrement(sends) > 0) return answer
					// The progress arrives before the first answer does, and another page is turned over it.
					const left = reconciled(registry.get(unsentAtom), progressOf(moved))
					assert.isTrue(HashMap.isEmpty(left))
					registry.set(unsentAtom, read(left, moved, [3]))
					yield* Effect.yieldNow
					return answer
				})
			)(0)
			assert.deepStrictEqual(MutableRef.get(server).reading, at(3, {done: false}))
		})
	)

	test.effect(
		'never un-finishes a chapter the server holds finished',
		Effect.fnUntraced(function* () {
			const finished: Server = {epoch: 'a', reading: at(5, {done: true}), version: 5}
			const phone = yield* sentTo(read(HashMap.empty(), finished, [4]), finished)
			yield* phone.send
			assert.deepStrictEqual(MutableRef.get(phone.server).reading, at(4, {done: true}))
			const unaware = yield* sentTo(read(HashMap.empty(), {...finished, reading: at(1, {done: false})}, [4]), finished)
			yield* unaware.send
			assert.deepStrictEqual(MutableRef.get(unaware.server).reading, at(4, {done: true}))
		})
	)
})
