import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Fiber,
	HashSet,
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

import {Choice, Game, Join, Key, Move, Run, SignalError} from './contract.ts'
import type {Moved, Welcome} from './contract.ts'
import {Rooms} from './server.ts'
import {World} from './world.ts'

import {Deed} from '#rules/foe.ts'

const GARDEN = Choice.make({style: Option.none(), world: 'garden'})

const rooms = Rooms.layer.pipe(
	Layer.build,
	Effect.map(services => Context.get(services, Rooms))
)

function opened(key: number) {
	return Join.make({
		game: Game.make({
			choice: Choice.make({style: Option.none(), world: 'foundry'}),
			run: Run.make(`${key}`),
			seconds: 0,
			settled: World.fresh('foundry', {dice: key, id: 1, tick: 0}).settled
		}),
		keys: [Key.make(`${key}`)]
	})
}

const phone = Effect.fnUntraced(function* (server: typeof Rooms.Service, connection: number, join: Join) {
	const welcomes = MutableRef.make<readonly Welcome[]>([])
	const answers = MutableRef.make<readonly Moved[]>([])
	const world = World.fresh('foundry', {dice: 1, id: 1, tick: 0})
	const fiber = yield* server.join(join, connection).pipe(
		Stream.runForEach(welcome => Effect.sync(() => MutableRef.update(welcomes, Array.append(welcome)))),
		Effect.forkScoped
	)
	yield* TestClock.adjust('10 millis')
	const says = Effect.fnUntraced(function* (more: Partial<Move>) {
		yield* server
			.move(Move.make({deeds: [], mark: world.mark(), pick: Option.none(), world: 'foundry', ...more}), connection)
			.pipe(
				Effect.map(moved => MutableRef.update(answers, Array.append(moved))),
				Effect.forkScoped
			)
		yield* TestClock.adjust('1 millis')
	})
	return {
		answers: Effect.sync(() => MutableRef.get(answers)),
		fiber,
		last: Effect.suspend(() => pipe(MutableRef.get(welcomes), Array.last, Effect.fromOption)),
		says
	}
})

const cut = Deed.cases.Cut.make({by: 1, isHeavy: true, isLoaded: true, n: 1, tick: 1, x: 0, z: 0})

it.effect(
	'gives eight of us a seat each, and the ninth another game',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const phones = yield* Effect.forEach(Array.range(1, 9), key => phone(server, key, opened(key)), {concurrency: 1})
		const welcomes = yield* Effect.forEach(phones, Struct.get('last'), {concurrency: 1})
		assert.deepStrictEqual(Array.map(welcomes, Struct.get('seat')), [1, 2, 3, 4, 5, 6, 7, 8, 1])
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(welcomes, welcome => welcome.game.run))), 2)
	})
)

it.effect(
	'gives whoever comes back their seat, and a seat nobody uses to the next',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1, opened(1))
		yield* phone(server, 2, opened(2))
		yield* Fiber.interrupt(first.fiber)
		const back = yield* phone(server, 3, Join.make({game: opened(3).game, keys: [Key.make('3'), Key.make('1')]}))
		assert.strictEqual((yield* back.last).seat, 1)
		yield* Fiber.interrupt(back.fiber)
		yield* TestClock.adjust('7 seconds')
		const next = yield* phone(server, 4, opened(4))
		assert.strictEqual((yield* next.last).seat, 1)
	})
)

it.effect(
	'counts a deed once and tells the others of it',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const one = yield* phone(server, 1, opened(1))
		const other = yield* phone(server, 2, opened(2))
		yield* other.says({})
		yield* one.says({deeds: [cut]})
		yield* one.says({deeds: [cut]})
		yield* other.says({})
		yield* other.says({})
		const heard = Array.flatMap(yield* other.answers, Struct.get('news'))
		assert.strictEqual(Array.countBy(heard, Predicate.isTagged('Done')), 1)
		assert.isTrue(Array.every(heard, news => !Predicate.isTagged(news, 'Done') || news.deed.by === 1))
	})
)

it.effect(
	'files everything under who did it, whatever they say',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const one = yield* phone(server, 1, opened(1))
		const other = yield* phone(server, 2, opened(2))
		yield* one.says({deeds: [{...cut, by: 2}]})
		yield* Effect.replicateEffect(other.says({}), 4)
		const heard = Array.flatMap(yield* other.answers, Struct.get('news'))
		assert.isTrue(Array.some(heard, news => Predicate.isTagged(news, 'Done') && news.deed.by === 1))
	})
)

it.effect(
	'shows everybody the world one of them picked, once',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const one = yield* phone(server, 1, opened(1))
		const other = yield* phone(server, 2, opened(2))
		yield* one.says({pick: Option.some({choice: GARDEN, n: 1}), world: 'garden'})
		assert.strictEqual((yield* other.last).game.choice.world, 'garden')
		yield* other.says({pick: Option.some({choice: opened(2).game.choice, n: 1})})
		yield* one.says({pick: Option.some({choice: GARDEN, n: 1}), world: 'garden'})
		assert.strictEqual((yield* other.last).game.choice.world, 'foundry')
	})
)

it.effect(
	'goes on with the game a phone kept after the server started again',
	Effect.fnUntraced(function* () {
		const kept: Game = opened(1).game
		const server = yield* rooms
		const settled = {...kept.settled, foe: {...kept.settled.foe, hp: 40}, tick: 6000}
		const welcome = yield* (yield* phone(
			server,
			1,
			Join.make({game: Game.make({choice: kept.choice, run: kept.run, seconds: 51, settled}), keys: [Key.make('1')]})
		)).last
		assert.strictEqual(welcome.game.settled.foe.hp, 40)
		assert.isAtLeast(welcome.game.seconds, 51)
		assert.strictEqual(Number.sign(welcome.game.settled.tick - 5999), 1)
	})
)

it.effect(
	'answers nobody who did not join',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const world = World.fresh('foundry', {dice: 1, id: 1, tick: 0})
		const move = Move.make({deeds: [], mark: world.mark(), pick: Option.none(), world: 'foundry'})
		const error = yield* Effect.flip(server.move(move, 5))
		assert.instanceOf(error, SignalError)
	})
)
