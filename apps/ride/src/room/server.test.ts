import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, Fiber, Layer, MutableRef, Option, Stream, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {Change, Mark, News, TODAY, VariantId} from './contract.ts'
import type {Place} from './contract.ts'
import {Rooms} from './server.ts'

// One server per test.
const rooms = Rooms.layer.pipe(
	Layer.build,
	Effect.map(services => Context.get(services, Rooms))
)

function markOf(place: Place, s: number) {
	return Mark.make({air: false, hold: false, place, s, speed: 20, thrown: false, vs: 20, vx: 0, vy: 0, x: 0, y: 0})
}

// A phone in a game: everything it heard, and what it heard of one kind last.
const phone = Effect.fnUntraced(function* (server: typeof Rooms.Service, connection: number) {
	const heard = MutableRef.make<readonly News[]>([])
	const fiber = yield* server.join(connection).pipe(
		Stream.runForEach(news =>
			Effect.sync(() => {
				MutableRef.set(heard, [...MutableRef.get(heard), news])
			})
		),
		Effect.forkScoped
	)
	yield* TestClock.adjust('10 millis')
	return {
		fiber,
		last: <Tag extends News['_tag']>(tag: Tag) =>
			pipe(MutableRef.get(heard), Array.filter(News.isAnyOf([tag])), Array.last, Effect.fromOption)
	}
})

it.effect(
	'gives everybody the first free place, the fifth a new game, and a place left behind to the next',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1)
		const second = yield* phone(server, 2)
		yield* phone(server, 3)
		const fourth = yield* phone(server, 4)
		const fifth = yield* phone(server, 5)
		assert.strictEqual((yield* second.last('Welcome')).place, 1)
		assert.strictEqual((yield* fourth.last('Welcome')).place, 3)
		assert.strictEqual((yield* fifth.last('Welcome')).place, 0)
		yield* Fiber.interrupt(second.fiber)
		yield* TestClock.adjust('10 millis')
		const crew = yield* first.last('Crew')
		assert.deepStrictEqual(crew.places, [0, 2, 3])
		const next = yield* phone(server, 6)
		assert.strictEqual((yield* next.last('Welcome')).place, 1)
	})
)

it.effect(
	'tells everybody a change, whoever made it, and a late joiner all of them',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1)
		const second = yield* phone(server, 2)
		yield* server.choose(Change.cases.Picked.make({axis: 'steering', variant: VariantId.make('direct')}), 1, 2)
		yield* server.choose(Change.cases.Slid.make({slider: 'dive', value: 6}), 1, 1)
		yield* TestClock.adjust('10 millis')
		assert.strictEqual((yield* first.last('Chosen')).choice.one.steering, 'direct')
		assert.strictEqual((yield* second.last('Chosen')).count, 1)
		const welcome = yield* (yield* phone(server, 3)).last('Welcome')
		assert.strictEqual(welcome.choice.one.steering, 'direct')
		assert.strictEqual(welcome.choice.sliders.dive, 6)
	})
)

it.effect(
	'starts a late joiner beside whoever is furthest ahead, with the giants that are left',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		yield* phone(server, 1)
		yield* phone(server, 2)
		yield* server.move([markOf(0, 900)], 1)
		yield* server.move([markOf(1, 1200)], 2)
		yield* server.shatter(3, 1)
		yield* server.shatter(3, 2)
		const welcome = yield* (yield* phone(server, 3)).last('Welcome')
		assert.deepStrictEqual(welcome.broke, [3])
		assert.deepStrictEqual(Option.map(welcome.near, Struct.get('s')), Option.some(1200))
	})
)

it.effect(
	'gives the place of a phone that went silent to the next',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const silent = yield* phone(server, 1)
		const second = yield* phone(server, 2)
		yield* Effect.forEach(
			Array.range(1, 12),
			n => Effect.andThen(server.move([markOf(1, n)], 2), TestClock.adjust('1 second')),
			{concurrency: 1, discard: true}
		)
		yield* Fiber.await(silent.fiber)
		const crew = yield* second.last('Crew')
		assert.deepStrictEqual(crew.places, [1])
		assert.strictEqual(crew.owner, 1)
	})
)

it.effect(
	'passes on only the riders a phone moves: its own, and the empty places for the first',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1)
		const second = yield* phone(server, 2)
		yield* server.move([markOf(0, 1), markOf(1, 1), markOf(2, 1)], 1)
		yield* server.move([markOf(0, 2), markOf(1, 2), markOf(2, 2)], 2)
		yield* TestClock.adjust('10 millis')
		assert.deepStrictEqual(Array.map((yield* second.last('Moved')).marks, Struct.get('place')), [0, 2])
		assert.deepStrictEqual(Array.map((yield* first.last('Moved')).marks, Struct.get('place')), [1])
	})
)

it.effect(
	'keeps a game for a phone that was only locked, and not for one that left',
	Effect.fnUntraced(function* () {
		const server = yield* rooms
		const first = yield* phone(server, 1)
		yield* server.choose(Change.cases.Slid.make({slider: 'dive', value: 6}), 1, 1)
		yield* server.shatter(3, 1)
		yield* Fiber.interrupt(first.fiber)
		yield* TestClock.adjust('50 seconds')
		const back = yield* phone(server, 2)
		assert.strictEqual((yield* back.last('Welcome')).choice.sliders.dive, 6)
		// It may start at the first giant again.
		assert.deepStrictEqual((yield* back.last('Welcome')).broke, [])
		yield* Fiber.interrupt(back.fiber)
		yield* TestClock.adjust('70 seconds')
		const welcome = yield* (yield* phone(server, 3)).last('Welcome')
		assert.strictEqual(welcome.choice.sliders.dive, TODAY.sliders.dive)
	})
)
