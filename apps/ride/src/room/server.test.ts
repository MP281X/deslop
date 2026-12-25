import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Fiber,
	Function,
	Layer,
	MutableRef,
	Number,
	Predicate,
	Stream,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {
	Change,
	Deed,
	Join,
	Key,
	Move,
	GameState,
	News,
	Run,
	TODAY,
	UNTOLD,
	VariantId,
	Won,
	Word,
	changed
} from './contract.ts'
import type {Moved, Place, Welcome} from './contract.ts'
import {Rooms} from './server.ts'

import {World} from '#game/world.ts'
import {PARTS} from '#giants/crowd.ts'
import {Figures} from '#rig/figures.ts'

// One server per test.
const rooms = Rooms.layer.pipe(
	Layer.build,
	Effect.map(services => Context.get(services, Rooms))
)

const heavy = Change.cases.Slid.make({slider: 'gravity', value: 40})
const direct = Change.cases.Picked.make({axis: 'steering', variant: VariantId.make('leash')})

// A page that has just been opened.
function opened(key: number, place: Place = 0) {
	const world = new World(new Figures(), Function.constVoid, {dice: key, run: Run.make(`${key}`)})
	return Join.make({
		count: 0,
		isLive: true,
		keys: [Key.make(`${key}`)],
		mark: world.mine.mark(),
		place,
		ride: world.save()
	})
}

// It comes in, and says what it did.
const phone = Effect.fnUntraced(function* (server: typeof Rooms.Service, connection: number, join: Join) {
	const welcomes = MutableRef.make<readonly Welcome[]>([])
	const answers = MutableRef.make<readonly Moved[]>([])
	const fiber = yield* server.join(join, connection).pipe(
		Stream.runForEach(welcome => Effect.sync(() => MutableRef.set(welcomes, [...MutableRef.get(welcomes), welcome]))),
		Effect.forkScoped
	)
	yield* TestClock.adjust('10 millis')
	const welcome = yield* pipe(MutableRef.get(welcomes), Array.head, Effect.fromOption)
	// The answer comes later.
	const does = Effect.fnUntraced(function* (...deeds: readonly Deed[]) {
		const move = Move.make({
			deeds: Array.map(deeds, (deed, n) => ({count: Number.increment(n), deed})),
			heard: welcome.ride.heard,
			mark: join.mark,
			seconds: welcome.ride.seconds
		})
		yield* server.move(move, connection).pipe(
			Effect.map(moved => MutableRef.set(answers, [...MutableRef.get(answers), moved])),
			Effect.forkScoped
		)
		yield* TestClock.adjust('1 millis')
	})
	return {
		answers: Effect.sync(() => MutableRef.get(answers)),
		does,
		fiber,
		// Everything since it came in, with as many moves as may wait.
		news: Effect.gen(function* () {
			yield* Effect.replicateEffect(does(), 4)
			return pipe(MutableRef.get(answers), Array.takeRight(1), Array.flatMap(Struct.get('news')))
		}),
		welcome,
		welcomes: Effect.sync(() => MutableRef.get(welcomes))
	}
})

it.effect(
	'gives everybody a place of their own, and the fifth a new game',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const phones = yield* Effect.forEach([1, 2, 3, 4, 5], connection => phone(server, connection, opened(connection)), {
			concurrency: 1
		})
		assert.deepStrictEqual(
			Array.map(phones, one => one.welcome.place),
			[0, 1, 2, 3, 0]
		)
		assert.deepStrictEqual(
			Array.map(phones, one => one.welcome.ride.run),
			Array.map([1, 1, 1, 1, 5], run => Run.make(`${run}`))
		)
	})
)

it.effect(
	'tells everybody of two changes in one order, and counts none of them twice',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* first.does(Deed.cases.Changed.make({change: heavy}))
		yield* second.does(Deed.cases.Changed.make({change: direct}))
		yield* first.does(Deed.cases.Changed.make({change: heavy}))
		yield* TestClock.adjust('10 millis')
		const news = yield* first.news
		assert.deepStrictEqual(news, yield* second.news)
		assert.deepStrictEqual(
			Array.flatMap(news, one => (Predicate.isTagged(one, 'Changed') ? [one.change] : [])),
			[heavy, direct]
		)
		// Whoever comes in between hears it too, and after it everything plays that way.
		assert.lengthOf((yield* phone(server, 3, opened(3))).welcome.ride.coming, 2)
		yield* TestClock.adjust('1 second')
		const choice = (yield* phone(server, 4, opened(4))).welcome.ride.choice
		assert.strictEqual(choice.sliders.gravity, 40)
		assert.strictEqual(choice.one.steering, 'leash')
	})
)

it.effect(
	'answers a friend at once when somebody did something, and else with a later move',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* first.does()
		yield* second.does()
		assert.lengthOf(yield* first.answers, 0)
		yield* second.does(Deed.cases.Broke.make({giant: 0}))
		const news = pipe(yield* first.answers, Array.flatMap(Struct.get('news')), Array.filter(News.isAnyOf(['Broke'])))
		assert.deepStrictEqual(Array.map(news, Struct.pick(['giant', 'place'])), [{giant: 0, place: 1}])
	})
)

it.effect(
	'gives a giant to the first who broke it',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		const broke = Deed.cases.Broke.make({giant: 0})
		yield* second.does(broke)
		yield* first.does(broke)
		yield* TestClock.adjust('10 millis')
		const hearts = Array.filter(yield* first.news, News.isAnyOf(['Broke']))
		assert.deepStrictEqual(Array.map(hearts, Struct.pick(['giant', 'place'])), [{giant: 0, place: 1}])
	})
)

it.effect(
	'hears of a heart that broke while the line was gone, and when that was',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const heart = Won.make({at: -1, giant: 4, place: 1})
		const ride = GameState.make(Struct.assign(first.welcome.ride, {won: [heart]}))
		const second = yield* phone(server, 2, Join.make(Struct.assign(opened(2), {ride})))
		assert.deepStrictEqual(second.welcome.ride.won, [heart])
		const news = Array.filter(yield* first.news, News.isAnyOf(['Broke']))
		assert.deepStrictEqual(Array.map(news, Struct.pick(['at', 'place'])), [{at: -1, place: 1}])
	})
)

it.effect(
	'lets no phone that slept long, and none that lies, push newer hearts away',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const join = opened(1)
		const won = Array.makeBy(8, n => Won.make({at: 80 + n, giant: 20 + n, place: 0}))
		const ride = GameState.make(
			Struct.assign(join.ride, {broke: Array.map(won, one => one.giant * PARTS), seconds: 90, won})
		)
		const first = yield* phone(server, 1, Join.make(Struct.assign(join, {ride})))
		const old = Array.makeBy(8, n => Won.make({at: n, giant: n, place: 1}))
		const slept = GameState.make(Struct.assign(ride, {broke: Array.map(old, one => one.giant * PARTS), won: old}))
		const second = yield* phone(server, 2, Join.make(Struct.assign(opened(2), {ride: slept})))
		assert.deepStrictEqual(second.welcome.ride.won, won)
		assert.deepStrictEqual(
			pipe(yield* first.news, Array.filter(News.isAnyOf(['Broke'])), Array.map(Struct.get('at'))),
			Array.map(old, Struct.get('at'))
		)
		const lie = GameState.make(Struct.assign(ride, {won: [Won.make({at: 1e6, giant: 40, place: 1})]}))
		const third = yield* phone(server, 3, Join.make(Struct.assign(opened(3), {ride: lie})))
		assert.isTrue(Array.every(third.welcome.ride.won, one => one.at <= third.welcome.ride.seconds))
	})
)

it.effect(
	'keeps the seat of a phone that is gone for a moment, and gives it away later',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* Fiber.interrupt(first.fiber)
		yield* TestClock.adjust('2 seconds')
		assert.strictEqual((yield* phone(server, 3, opened(3))).welcome.place, 2)
		const again = yield* phone(server, 4, opened(1))
		assert.strictEqual(again.welcome.place, 0)
		// A page opened from what this one kept has its seat from then on.
		const back = yield* phone(
			server,
			6,
			Join.make(Struct.assign(opened(6), {keys: Array.make(Key.make('6'), Key.make('1'))}))
		)
		assert.strictEqual(back.welcome.place, 0)
		assert.strictEqual((yield* phone(server, 7, opened(1))).welcome.place, 3)
		yield* Fiber.interrupt(back.fiber)
		yield* Effect.forEach(Array.range(1, 7), () => Effect.andThen(TestClock.adjust('1 second'), second.does()), {
			concurrency: 1,
			discard: true
		})
		assert.strictEqual((yield* phone(server, 5, opened(5))).welcome.place, 0)
	})
)

it.effect(
	'goes on with the ride a phone brings to a new server',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const join = opened(1, 2)
		const ride = GameState.make(Struct.assign(join.ride, {broke: [0, 1], seconds: 90}))
		const welcome = (yield* phone(server, 1, Join.make(Struct.assign(join, {ride})))).welcome
		assert.strictEqual(welcome.place, 2)
		assert.strictEqual(welcome.ride.run, join.ride.run)
		assert.deepStrictEqual(welcome.ride.broke, [0, 1])
		assert.isAtLeast(welcome.ride.seconds, 90)
	})
)

it.effect(
	'throws nobody who slept, and forgets a game that was left',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		const change = Deed.cases.Changed.make({change: heavy})
		const word = Word.make({rule: VariantId.make('throw'), to: 0, values: []})
		yield* Fiber.interrupt(first.fiber)
		yield* second.does(Deed.cases.Said.make({word}), change)
		const asleep = Join.make(Struct.assign(opened(1), {isLive: false, ride: first.welcome.ride}))
		const awake = Join.make(Struct.assign(asleep, {isLive: true}))
		assert.lengthOf((yield* phone(server, 3, asleep)).welcome.missed, 0)
		const back = yield* phone(server, 4, awake)
		assert.lengthOf(back.welcome.missed, 1)
		yield* Fiber.interrupt(second.fiber)
		yield* Fiber.interrupt(back.fiber)
		yield* TestClock.adjust('2 minutes')
		const next = (yield* phone(server, 5, opened(5))).welcome.ride
		assert.strictEqual(next.run, Run.make('5'))
		assert.strictEqual(next.choice.sliders.gravity, TODAY.sliders.gravity)
	})
)

it.effect(
	'goes on with what the last to leave knows, whoever comes back first',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const old = opened(1)
		const choice = changed(old.ride.choice, heavy)
		const ride = GameState.make(Struct.assign(old.ride, {choice, heard: 3}))
		const first = yield* phone(server, 1, old)
		const last = yield* phone(server, 2, Join.make(Struct.assign(opened(2), {ride})))
		yield* TestClock.adjust('10 millis')
		assert.strictEqual(last.welcome.place, 1)
		assert.strictEqual((yield* Effect.fromOption(Array.last(yield* first.welcomes))).ride.choice.sliders.gravity, 40)
	})
)

it.effect(
	'keeps what was changed since, and calls no other game the same',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		yield* first.does(Deed.cases.Changed.make({change: heavy}))
		const ride = GameState.make(Struct.assign(first.welcome.ride, {heard: 9}))
		const second = yield* phone(server, 2, Join.make(Struct.assign(opened(2), {ride})))
		assert.strictEqual(second.welcome.ride.run, first.welcome.ride.run)
		assert.lengthOf(second.welcome.ride.coming, 1)
		yield* phone(server, 3, opened(3))
		yield* phone(server, 4, opened(4))
		const fifth = Join.make(Struct.assign(opened(5), {ride}))
		assert.notStrictEqual((yield* phone(server, 5, fifth)).welcome.ride.run, first.welcome.ride.run)
	})
)

it.effect(
	'gives the whole game to a phone that missed more than is kept',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		yield* Effect.forEach(
			[2, 3, 4],
			Effect.fnUntraced(function* (key) {
				const friend = yield* phone(server, key, opened(key))
				const broken = Array.makeBy(UNTOLD, n => Deed.cases.Broke.make({giant: PARTS * (UNTOLD * key + n)}))
				yield* friend.does(...broken)
			}),
			{concurrency: 1, discard: true}
		)
		assert.lengthOf(yield* first.welcomes, 1)
		yield* first.does()
		const [, whole] = yield* first.welcomes
		assert.strictEqual(whole?.ride.heard, 3 * UNTOLD)
	})
)
