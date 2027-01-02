import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Effect,
	Fiber,
	HashSet,
	Layer,
	Number,
	Option,
	Ref,
	Schema,
	Stream,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {Presence} from './server.ts'

import {
	PACE,
	PREFERRED,
	ROOM_SIZE,
	Color,
	JoinVisitor,
	MoveVisitor,
	PresenceError,
	Scene,
	Visitor,
	VisitorId
} from '#presence/contract.ts'

const OBSERVER = VisitorId.make('observer')
const GUEST = VisitorId.make('a3b4c5d6e7')
const join = JoinVisitor.make({at: Option.none(), color: '#da702c', watch: true})
const onCv = JoinVisitor.make({at: Option.none(), color: '#da702c', watch: false})

// One room per test: the room's state never carries from one test to the next.
const room = Presence.layer.pipe(
	Layer.build,
	Effect.map(services => Context.get(services, Presence))
)

// The room publishes at most once per 33 ms and a change can wait behind one already pulled, so two periods publish it.
const publish = Effect.andThen(TestClock.adjust('33 millis'), TestClock.adjust('33 millis'))

function at(id: VisitorId, x: number, y: number) {
	return (scene: Scene) =>
		Array.some(scene.visitors, visitor => visitor.id === id && visitor.x === x && visitor.y === y)
}

// A tab in the room: its cursor's public id, the scene it read last, a wait for the first scene that matches, and how many scenes it has read.
const tab = Effect.fnUntraced(function* (
	presence: typeof Presence.Service,
	session: VisitorId,
	connection: number,
	payload: JoinVisitor = join
) {
	const ready = yield* Deferred.make<Scene>()
	const seen = yield* SubscriptionRef.make<Option.Option<Scene>>(Option.none())
	const read = yield* Ref.make(0)

	const fiber = yield* presence.join(payload, connection, session).pipe(
		Stream.runForEach(
			Effect.fnUntraced(function* (scene) {
				yield* SubscriptionRef.set(seen, Option.some(scene))
				yield* Ref.update(read, Number.increment)
				yield* Deferred.succeed(ready, scene)
			})
		),
		Effect.forkScoped
	)
	const own = (yield* Deferred.await(ready)).own
	return {
		fiber,
		latest: Effect.flatMap(SubscriptionRef.get(seen), Effect.fromOption),
		own,
		read,
		until: Effect.fnUntraced(function* (predicate: (scene: Scene) => boolean) {
			return yield* SubscriptionRef.changes(seen).pipe(
				Stream.filter(Option.exists(predicate)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption),
				Effect.flatMap(Effect.fromOption)
			)
		})
	}
})

it.effect(
	'joins at the resting pointer and includes the visitor in the first scene',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const point = MoveVisitor.make({x: 0.72, y: 0.4})
		const joined = yield* Effect.forkScoped(
			Stream.runHead(presence.join(JoinVisitor.make({at: Option.some(point), color: '#da702c', watch: true}), 7, GUEST))
		)
		yield* publish
		const scene = Option.getOrThrow(yield* Fiber.join(joined))
		assert.isTrue(at(scene.own, point.x, point.y)(scene))
	})
)

it.effect(
	'shares one cursor among a guest’s tabs until the last one leaves',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		const first = yield* tab(presence, GUEST, 1)
		yield* publish
		const scene = yield* observer.until(next => Array.length(next.visitors) === 2)
		assert.notStrictEqual(first.own, observer.own)
		assert.deepStrictEqual(
			Array.findFirst(scene.visitors, visitor => visitor.id === first.own),
			Option.some(Visitor.make({color: '#d0a215', id: first.own, isDrawn: false, name: 'Guest-a3b4c5', x: 0.5, y: 0.5}))
		)

		yield* presence.move(MoveVisitor.make({x: 0.2, y: 0.3}), 1)
		yield* publish
		yield* observer.until(at(first.own, 0.2, 0.3))

		// A reloaded tab rejoins with its own random colour and no pointer yet: the shared cursor stays where and as it was.
		const second = yield* tab(presence, GUEST, 2)
		assert.strictEqual(second.own, first.own)
		yield* publish
		assert.deepStrictEqual(
			Array.findFirst((yield* observer.latest).visitors, visitor => visitor.id === first.own),
			Option.some(Visitor.make({color: '#d0a215', id: first.own, isDrawn: true, name: 'Guest-a3b4c5', x: 0.2, y: 0.3}))
		)
		// A new move made before another tab could join does move the shared cursor.
		const third = yield* tab(
			presence,
			GUEST,
			3,
			JoinVisitor.make({at: Option.some(MoveVisitor.make({x: 0.6, y: 0.1})), color: join.color, watch: true})
		)
		yield* publish
		yield* observer.until(at(first.own, 0.6, 0.1))
		yield* Fiber.interrupt(third.fiber)
		yield* Fiber.interrupt(first.fiber)
		yield* presence.move(MoveVisitor.make({x: 0.7, y: 0.7}), 2)
		yield* publish
		yield* observer.until(at(first.own, 0.7, 0.7))
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.1, y: 0.1}), 1)), PresenceError)

		yield* Fiber.interrupt(second.fiber)
		yield* publish
		const after = yield* observer.until(next => !Array.some(next.visitors, visitor => visitor.id === first.own))
		assert.deepStrictEqual(Array.map(after.visitors, Struct.get('id')), [observer.own])
	})
)

it.effect(
	'gives each socket its own move budget',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		yield* tab(presence, GUEST, 1)
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.2, y: 0.2}), 2)), PresenceError)

		// A move and every one underway behind it may come at once; one more is refused until the average catches up.
		yield* Effect.repeat(presence.move(MoveVisitor.make({x: 0.2, y: 0.2}), 1), {times: PACE.underway})
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.3, y: 0.3}), 1)), PresenceError)
		yield* TestClock.adjust('33 millis')
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.3}), 1)
	})
)

it.effect(
	'publishes at most one scene per 33 ms however often cursors move',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		yield* Effect.forEach(Array.range(1, 5), index => tab(presence, VisitorId.make(`visitor-${index}`), index), {
			concurrency: 1,
			discard: true
		})
		const before = yield* Ref.get(observer.read)
		// A second of five cursors each moving 20 times a second: 100 changes.
		yield* Effect.forEach(
			Array.range(0, 99),
			tick =>
				Effect.andThen(
					TestClock.adjust('10 millis'),
					presence.move(MoveVisitor.make({x: Number.increment(tick) / 100, y: 0.5}), 1 + (tick % 5))
				),
			{concurrency: 1, discard: true}
		)
		assert.isAtMost((yield* Ref.get(observer.read)) - before, 31)
	})
)

it.effect(
	'admits 128 guests and 256 sockets',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		yield* Effect.forEach(
			Array.range(0, 127),
			index => tab(presence, VisitorId.make(`visitor-${index}`), 1000 + index),
			{concurrency: 1, discard: true}
		)
		assert.instanceOf(
			yield* Effect.flip(Stream.runHead(presence.join(join, 5000, VisitorId.make('overflow')))),
			PresenceError
		)
		const shared = VisitorId.make('visitor-0')
		yield* Effect.forEach(Array.range(0, 127), index => tab(presence, shared, 2000 + index), {
			concurrency: 1,
			discard: true
		})
		assert.instanceOf(yield* Effect.flip(Stream.runHead(presence.join(join, 5001, shared))), PresenceError)
	})
)

it.effect(
	'publishes nothing while the room is still, and the next meaningful move at once',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const reader = yield* tab(presence, GUEST, 1)
		yield* presence.move(MoveVisitor.make({x: 0.5, y: 0.5}), 1)
		yield* publish
		const before = yield* Ref.get(reader.read)
		yield* TestClock.adjust('1 second')
		yield* presence.move(MoveVisitor.make({x: 0.5, y: 0.5}), 1)
		yield* publish
		assert.strictEqual(yield* Ref.get(reader.read), before)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 1)
		yield* publish
		assert.isTrue(at(reader.own, 0.3, 0.4)(yield* reader.latest))
	})
)

it.effect(
	'counts a reader of the printable CV without drawing a cursor, and one visitor with both pages open once',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		const received = yield* Ref.make<Scene[]>([])
		const cv = yield* presence.join(onCv, 1, GUEST).pipe(
			Stream.runForEach(scene => Ref.update(received, Array.append(scene))),
			Effect.forkScoped
		)
		const own = GUEST
		yield* publish
		const reading = yield* observer.until(next => Array.length(next.visitors) === 2)
		assert.deepStrictEqual(
			pipe(reading.visitors, Array.findFirst(Visitor.withId(own)), Option.map(Struct.get('isDrawn'))),
			Option.some(false)
		)

		// The same visitor opens the profile too and points: still one visitor, now with a cursor.
		const profile = yield* tab(presence, GUEST, 2)
		yield* presence.move(MoveVisitor.make({x: 0.2, y: 0.3}), 2)
		assert.strictEqual(profile.own, own)
		yield* publish
		const both = yield* observer.until(next =>
			Array.some(next.visitors, visitor => visitor.id === own && visitor.isDrawn)
		)
		assert.strictEqual(Array.length(both.visitors), 2)

		// Closing the profile keeps the visitor, who still reads the CV, without a cursor.
		yield* Fiber.interrupt(profile.fiber)
		yield* publish
		yield* observer.until(next => Array.some(next.visitors, visitor => visitor.id === own && !visitor.isDrawn))
		// The CV receives one empty acknowledgement on join and no roster or movements afterwards.
		assert.deepStrictEqual(yield* Ref.get(received), [Scene.make({own, visitors: []})])

		// Closing the last tab removes the visitor from the room.
		yield* Fiber.interrupt(cv)
		yield* publish
		const after = yield* observer.until(next => !Array.some(next.visitors, visitor => visitor.id === own))
		assert.deepStrictEqual(Array.map(after.visitors, Struct.get('id')), [observer.own])
	})
)

it.effect(
	'a page cannot name its own cursor',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const spoofed = yield* Schema.decodeUnknownEffect(JoinVisitor)({
			color: '#da702c',
			key: 'a3b4c5d6e7',
			name: 'public-login',
			watch: true
		})
		const scene = Option.getOrThrow(yield* Stream.runHead(presence.join(spoofed, 1, GUEST)))
		assert.deepStrictEqual(Array.map(scene.visitors, Struct.pick(['name'])), [{name: 'Guest-a3b4c5'}])
	})
)

it.effect(
	'assigns unique colours across visitors and reclaims freed colours',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const sharedPreference = JoinVisitor.make({at: Option.none(), color: PREFERRED[0], watch: true})
		yield* tab(presence, VisitorId.make('visitor-1'), 1, sharedPreference)
		const second = yield* tab(presence, VisitorId.make('visitor-2'), 2, sharedPreference)
		yield* tab(presence, VisitorId.make('visitor-3'), 3, sharedPreference)
		const fourth = yield* tab(presence, VisitorId.make('visitor-4'), 4, sharedPreference)
		yield* publish

		const full = yield* fourth.latest
		const allColors = Array.map(full.visitors, Struct.get('color'))
		assert.strictEqual(Array.length(allColors), 4)
		assert.strictEqual(HashSet.size(HashSet.fromIterable(allColors)), 4)

		// Free one visitor's colour and verify the next visitor reclaims it instead of colliding.
		const freed = Option.getOrThrow(Array.findFirst(full.visitors, Visitor.withId(second.own))).color
		yield* Fiber.interrupt(second.fiber)
		yield* publish
		const replacement = yield* tab(presence, VisitorId.make('visitor-5'), 5, sharedPreference)
		yield* publish
		const afterReplace = yield* replacement.latest
		assert.deepStrictEqual(
			pipe(afterReplace.visitors, Array.findFirst(Visitor.withId(replacement.own)), Option.map(Struct.get('color'))),
			Option.some(freed)
		)
		assert.strictEqual(
			pipe(afterReplace.visitors, Array.map(Struct.get('color')), HashSet.fromIterable, HashSet.size),
			4
		)

		assert.strictEqual(HashSet.size(HashSet.fromIterable(Color.literals)), ROOM_SIZE)
		const overflow = yield* tab(presence, VisitorId.make('visitor-6'), 6, sharedPreference)
		yield* publish
		const overflowScene = yield* overflow.latest
		assert.strictEqual(
			pipe(overflowScene.visitors, Array.map(Struct.get('color')), HashSet.fromIterable, HashSet.size),
			5
		)
	})
)
