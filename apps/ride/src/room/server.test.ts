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
	Option,
	Predicate,
	Stream,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {
	BossMark,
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
	const hand = new World(Function.constVoid, {dice: 1, run: Run.make('1')}).hand()
	const sendWith = Effect.fnUntraced(function* (deeds: readonly {readonly count: number; readonly deed: Deed}[]) {
		const move = Move.make({
			deeds,
			hand,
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
		looks(next: FighterMark) {
			MutableRef.set(mark, next)
		},
		mark: join.mark,
		moved: Effect.gen(function* () {
			yield* Effect.replicateEffect(does(), 4)
			return yield* pipe(MutableRef.get(answers), Array.last, Effect.fromOption)
		}),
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

// He strikes at the first of you, right now.
function struck(key: number) {
	const join = opened(key)
	const world = new World(Function.constVoid, {dice: key, run: join.fight.run})
	world.sim.boss.string = ['slam']
	world.sim.boss.tgt = Option.some(world.sim.me)
	world.sim.boss.begin()
	world.sim.boss.t = 0.9
	return Join.make(Struct.assign(join, {fight: world.save()}))
}

function answer(kind: (typeof Deed.cases.Answer.Type)['kind'], blowId = 1) {
	return Deed.cases.Answer.make({at: [0, 1.2, 6], blowId, kind, stickX: 0, stickZ: -1, time: 0})
}

function cut(target: (typeof Deed.cases.Cut.Type)['target'], targetId = 0, moveN = 1) {
	return Deed.cases.Cut.make({
		at: [0, 1.5, 0],
		dir: [1, 0, 0],
		isAir: false,
		k: 'l1',
		moveN,
		part: 'body',
		target,
		targetId,
		time: 0,
		weight: 0.2
	})
}

function tagged(moved: Moved, tag: News['_tag']) {
	return Array.countBy(moved.news, News.isAnyOf([tag]))
}

it.effect(
	'turns one blow once, however often a parry is told, and only while he strikes',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, struck(1))
		yield* first.does(answer('parry'), answer('parry'), answer('parry'))
		const moved = yield* first.moved
		assert.strictEqual(tagged(moved, 'Parry'), 1)
		assert.isBelow(moved.boss.guard, 0.5)
		const calm = yield* phone(yield* rooms, 1, opened(2))
		yield* calm.does(answer('parry', 0), answer('parry', 1))
		assert.strictEqual(tagged(yield* calm.moved, 'Parry'), 0)
	})
)

it.effect(
	'takes a piece from whoever says the blow hit them, though they are already safe on their own screen',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, struck(1))
		first.looks(FighterMark.make(Struct.assign(first.mark, {inv: 1.1, pieces: 2, s: 'hurt' as const})))
		yield* first.does(answer('hurt'))
		const moved = yield* first.moved
		assert.strictEqual(moved.fighters[0]?.pieces, 2)
		assert.strictEqual(tagged(moved, 'Hurt'), 1)
	})
)

it.effect(
	'counts a swing once for each it touches: him, a shade and a friend',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const world = new World(Function.constVoid, {dice: 1, run: Run.make('1')})
		world.change(fourFriends)
		world.sim.boss.go('idle')
		for (const shade of world.sim.foes) {
			shade.go('free')
			shade.pieces = 3
		}
		const fight = FightState.make(Struct.assign(world.save(), {choice: changed(TODAY, fourFriends)}))
		const first = yield* phone(server, 1, Join.make(Struct.assign(opened(1), {fight})))
		const second = yield* phone(server, 2, opened(2))
		first.looks(
			FighterMark.make(
				Struct.assign(first.mark, {k: Option.some('l1' as const), n: 1, s: 'move' as const, t: 0.1, x: -4, z: -8})
			)
		)
		second.looks(FighterMark.make(Struct.assign(second.mark, {x: -3, z: -8})))
		yield* second.does()
		yield* first.does(cut('boss'), cut('boss'), cut('foe', 8), cut('foe', 8), cut('friend', 1), cut('friend', 1))
		const moved = yield* first.moved
		const hits = Array.filter(moved.news, News.isAnyOf(['Hit']))
		assert.deepStrictEqual(Array.map(hits, Struct.get('target')), ['boss', 'foe'])
		assert.strictEqual(moved.foes[0]?.pieces, 2)
		assert.strictEqual(moved.fighters[1]?.bruise, 0.25)
		assert.isBelow(moved.boss.dmg, 80)
	})
)

it.effect(
	'keeps somebody up whom a friend raised, though their machine has not heard of it',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const weak = FighterMark.make(Struct.assign(opened(1).mark, {pieces: 1}))
		const again = yield* phone(server, 1, Join.make(Struct.assign(struck(1), {mark: weak})))
		const second = yield* phone(server, 2, opened(2))
		yield* again.does(answer('hurt'))
		again.looks(FighterMark.make(Struct.assign(again.mark, {falls: 1, pieces: 0, s: 'down' as const})))
		assert.strictEqual((yield* again.moved).fighters[0]?.s, 'down')
		second.looks(FighterMark.make(Struct.assign(second.mark, {x: 1, z: 7})))
		yield* second.does(cut('down', 0, 1), cut('down', 0, 2), cut('down', 0, 3))
		assert.strictEqual(tagged(yield* second.moved, 'Raised'), 1)
		const moved = yield* again.moved
		assert.deepStrictEqual(
			pipe(
				moved.fighters,
				Array.take(1),
				Array.map(one => [one.s, one.pieces])
			),
			[['rise', 2]]
		)
	})
)

it.effect(
	'ends when he falls, and begins again for everybody',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const world = new World(Function.constVoid, {dice: 1, run: Run.make('1')})
		world.sim.boss.go('idle')
		world.sim.boss.face = 2
		world.sim.boss.dmg = Number.decrement(world.sim.boss.spec.full)
		const first = yield* phone(server, 1, Join.make(Struct.assign(opened(1), {fight: world.save()})))
		first.looks(FighterMark.make(Struct.assign(first.mark, {x: -4, z: -8})))
		yield* first.does(cut('boss'))
		assert.isTrue((yield* first.moved).won)
		yield* pipe(TestClock.adjust('1 second'), Effect.andThen(first.does()), Effect.replicateEffect(7))
		const moved = yield* first.moved
		assert.isFalse(moved.won)
		assert.strictEqual(moved.boss.dmg, 0)
		assert.strictEqual(tagged(moved, 'Restart'), 1)
	})
)

it.effect(
	'lets nobody walk into a running fight and set it as they like',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		yield* pipe(TestClock.adjust('1 second'), Effect.andThen(first.does()), Effect.replicateEffect(9))
		const wish = opened(1)
		const fight = FightState.make(
			Struct.assign(wish.fight, {boss: BossMark.make(Struct.assign(wish.fight.boss, {dmg: 2000})), heard: 999})
		)
		yield* phone(server, 2, Join.make(Struct.assign(opened(2), {fight})))
		assert.strictEqual((yield* first.moved).boss.dmg, 0)
	})
)
