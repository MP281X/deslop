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
	FightState,
	FighterMark,
	Join,
	Key,
	Move,
	News,
	Run,
	TODAY,
	VariantId,
	changed
} from './contract.ts'
import type {Moved, Place, Welcome} from './contract.ts'
import {Rooms} from './server.ts'
import {World} from './world.ts'

const rooms = Rooms.layer.pipe(
	Layer.build,
	Effect.map(services => Context.get(services, Rooms))
)

const otherLook = Change.cases.Picked.make({axis: 'look', variant: VariantId.make('a')})
const fourFriends = Change.cases.Slid.make({slider: 'friends', value: 4})

function opened(key: number, place: Place = 0) {
	const world = new World(Function.constVoid, {dice: key, run: Run.make(`${key}`)})
	return Join.make({count: 0, fight: world.save(), isLive: true, keys: [Key.make(`${key}`)], mark: world.mark(), place})
}

const phone = Effect.fnUntraced(function* (server: typeof Rooms.Service, connection: number, join: Join) {
	const welcomes = MutableRef.make<readonly Welcome[]>([])
	const answers = MutableRef.make<readonly Moved[]>([])
	const fiber = yield* server.join(join, connection).pipe(
		Stream.runForEach(welcome => Effect.sync(() => MutableRef.set(welcomes, [...MutableRef.get(welcomes), welcome]))),
		Effect.forkScoped
	)
	yield* TestClock.adjust('10 millis')
	const welcome = yield* pipe(MutableRef.get(welcomes), Array.head, Effect.fromOption)
	const count = MutableRef.make(0)
	const mark = MutableRef.make(join.mark)
	const sendWith = Effect.fnUntraced(function* (deeds: readonly {readonly count: number; readonly deed: Deed}[]) {
		const move = Move.make({
			deeds,
			heard: welcome.fight.heard,
			mark: MutableRef.get(mark),
			seconds: welcome.fight.seconds
		})
		yield* server.move(move, connection).pipe(
			Effect.map(moved => MutableRef.set(answers, [...MutableRef.get(answers), moved])),
			Effect.forkScoped
		)
		yield* TestClock.adjust('1 millis')
	})
	const does = Effect.fnUntraced(function* (...deeds: readonly Deed[]) {
		yield* sendWith(
			Array.map(deeds, deed => {
				const nextCount = Number.increment(MutableRef.get(count))
				MutableRef.set(count, nextCount)
				return {count: nextCount, deed}
			})
		)
	})
	const resend = Effect.fnUntraced(function* (sameCount: number, deed: Deed) {
		yield* sendWith([{count: sameCount, deed}])
	})
	return {
		answers: Effect.sync(() => MutableRef.get(answers)),
		does,
		fiber,
		moveTo(x: number, z: number) {
			MutableRef.set(mark, FighterMark.make(Struct.assign(MutableRef.get(mark), {x, z})))
		},
		news: Effect.gen(function* () {
			yield* Effect.replicateEffect(does(), 4)
			return pipe(MutableRef.get(answers), Array.takeRight(1), Array.flatMap(Struct.get('news')))
		}),
		resend,
		welcome,
		welcomes: Effect.sync(() => MutableRef.get(welcomes))
	}
})

it.effect(
	'gives up to 8 players a place of their own, and the ninth a new fight',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const phones = yield* Effect.forEach(
			[1, 2, 3, 4, 5, 6, 7, 8, 9],
			connection => phone(server, connection, opened(connection)),
			{concurrency: 1}
		)
		assert.deepStrictEqual(
			Array.map(phones, one => one.welcome.place),
			[0, 1, 2, 3, 4, 5, 6, 7, 0]
		)
		assert.deepStrictEqual(
			Array.map(phones, one => one.welcome.fight.run),
			Array.map([1, 1, 1, 1, 1, 1, 1, 1, 9], run => Run.make(`${run}`))
		)
	})
)

it.effect(
	'tells everybody of two menu changes in one order, and counts none twice',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* first.does(Deed.cases.Changed.make({change: fourFriends}))
		yield* second.does(Deed.cases.Changed.make({change: otherLook}))
		yield* first.resend(1, Deed.cases.Changed.make({change: fourFriends}))
		yield* TestClock.adjust('10 millis')
		const news = yield* first.news
		assert.deepStrictEqual(
			Array.flatMap(news, one => (Predicate.isTagged(one, 'Changed') ? [one.change] : [])),
			[fourFriends, otherLook]
		)
		yield* TestClock.adjust('1 second')
		const choice = (yield* phone(server, 4, opened(4))).welcome.fight.choice
		assert.strictEqual(choice.sliders.friends, 4)
		assert.strictEqual(choice.one.look, 'a')
	})
)

it.effect(
	'keeps the seat of a phone that drops briefly and gives it away later',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* Fiber.interrupt(first.fiber)
		yield* TestClock.adjust('2 seconds')
		assert.strictEqual((yield* phone(server, 3, opened(3))).welcome.place, 2)
		const again = yield* phone(server, 4, opened(1))
		assert.strictEqual(again.welcome.place, 0)
		yield* Fiber.interrupt(again.fiber)
		yield* Effect.forEach(Array.range(1, 8), () => Effect.andThen(TestClock.adjust('1 second'), second.does()), {
			concurrency: 1,
			discard: true
		})
		assert.strictEqual((yield* phone(server, 5, opened(5))).welcome.place, 0)
	})
)

it.effect(
	'carries broken slabs, boss damage, and menu choice across a server restart',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const join = opened(1, 2)
		const world = new World(Function.constVoid, {dice: 1, run: join.fight.run})
		world.sim.crack(0, 0)
		world.sim.boss.dmg = 900
		const saved = FightState.make(
			Struct.assign(world.save(), {choice: changed(TODAY, otherLook), heard: 5, seconds: 42})
		)
		const welcome = (yield* phone(server, 1, Join.make(Struct.assign(join, {fight: saved})))).welcome
		assert.strictEqual(welcome.place, 2)
		assert.strictEqual(welcome.fight.run, join.fight.run)
		assert.strictEqual(welcome.fight.boss.dmg, 900)
		assert.strictEqual(welcome.fight.choice.one.look, 'a')
		assert.isTrue(Array.some(welcome.fight.tiles, t => t.state !== 'whole'))
		// A late joiner receives the exact same broken slabs and boss damage.
		const late = (yield* phone(server, 2, opened(2))).welcome
		assert.strictEqual(late.fight.boss.dmg, 900)
		assert.deepStrictEqual(late.fight.tiles, welcome.fight.tiles)
	})
)

it.effect(
	'honors a cut and a parry sent with lookback timestamp',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		const second = yield* phone(server, 2, opened(2))
		yield* first.does(
			Deed.cases.Answer.make({
				at: [0, 1.2, 2],
				blowId: 0,
				kind: 'parry',
				stickX: 0,
				stickZ: -1,
				time: first.welcome.fight.seconds
			})
		)
		yield* TestClock.adjust('10 millis')
		const news = yield* second.news
		assert.isTrue(Array.some(news, News.isAnyOf(['Parry'])))
		// Move into sword reach, then after parry opens him a cut lands and announces Hit.
		first.moveTo(0, -6)
		yield* TestClock.adjust('500 millis')
		yield* first.does(
			Deed.cases.Cut.make({
				at: [0, 1.5, 0],
				dir: [1, 0, 0],
				isAir: false,
				k: 'l1',
				moveN: 1,
				part: 'body',
				target: 'boss',
				targetId: 0,
				time: first.welcome.fight.seconds + 0.5,
				weight: 0.2
			})
		)
		yield* TestClock.adjust('10 millis')
		const hitNews = yield* second.news
		assert.isTrue(Array.some(hitNews, n => Predicate.isTagged(n, 'Hit') || Predicate.isTagged(n, 'Clang')))
	})
)
