import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Effect,
	Fiber,
	Layer,
	Number,
	Option,
	Ref,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {TestClock} from 'effect/testing'

import {Presence} from './server.ts'

import type {Scene, VisitorId} from '#presence/contract.ts'
import {GuestKey, JoinVisitor, MoveVisitor, PresenceError, Visitor} from '#presence/contract.ts'

const OBSERVER = GuestKey.make('00000000-0000-4000-8000-000000000001')
const GUEST = GuestKey.make('00000000-0000-4000-8000-000000000002')

// One room per test: the room's state never carries from one test to the next.
const room = Presence.layer.pipe(
	Layer.provide(SecureRandom.layerWebCrypto),
	Layer.build,
	Effect.map(services => Context.get(services, Presence))
)

// The room publishes at most once per 50 ms and a change can wait behind one already pulled, so two periods publish it.
const publish = Effect.andThen(TestClock.adjust('50 millis'), TestClock.adjust('50 millis'))

function at(id: VisitorId, x: number, y: number) {
	return (scene: Scene) =>
		Array.some(scene.visitors, visitor => visitor.id === id && visitor.x === x && visitor.y === y)
}

// A tab in the room: its cursor's public id, the scene it read last, a wait for the first scene that matches, and how many scenes it has read.
const tab = Effect.fnUntraced(function* (presence: typeof Presence.Service, key: GuestKey, connection: number) {
	const ready = yield* Deferred.make<Scene>()
	const seen = yield* SubscriptionRef.make<Option.Option<Scene>>(Option.none())
	const read = yield* Ref.make(0)

	const fiber = yield* presence
		.join(JoinVisitor.make({at: Option.none(), color: '#da702c', key, name: `tab-${connection}`}), connection)
		.pipe(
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
			Stream.runHead(
				presence.join(JoinVisitor.make({at: Option.some(point), color: '#da702c', key: GUEST, name: 'Returning'}), 7)
			)
		)
		yield* publish
		const scene = Option.getOrThrow(yield* Fiber.join(joined))
		assert.isTrue(at(scene.own, point.x, point.y)(scene))
	})
)

it.effect(
	'shares one cursor among the tabs that hold a guest key until the last one leaves',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		const first = yield* tab(presence, GUEST, 1)
		yield* publish
		const scene = yield* observer.until(next => Array.length(next.visitors) === 2 && Array.length(next.bots) === 2)
		assert.notStrictEqual(first.own, observer.own)
		// The scene names the guest by its public id alone; the key stays with its tabs.
		assert.deepStrictEqual(
			Array.findFirst(scene.visitors, visitor => visitor.id === first.own),
			Option.some(Visitor.make({color: '#da702c', id: first.own, name: 'tab-1', x: 0.5, y: 0.5}))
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
			Option.some(Visitor.make({color: '#da702c', id: first.own, name: 'tab-1', x: 0.2, y: 0.3}))
		)
		yield* Fiber.interrupt(first.fiber)
		yield* presence.move(MoveVisitor.make({x: 0.7, y: 0.7}), 2)
		yield* publish
		yield* observer.until(at(first.own, 0.7, 0.7))
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.1, y: 0.1}), 1)), PresenceError)

		yield* Fiber.interrupt(second.fiber)
		yield* publish
		const after = yield* observer.until(next => !Array.some(next.visitors, visitor => visitor.id === first.own))
		assert.deepStrictEqual(Array.map(after.visitors, Struct.get('id')), [observer.own])
		assert.strictEqual(Array.length(after.bots), 2)
	})
)

it.effect(
	'gives each socket its own move budget',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		yield* tab(presence, GUEST, 1)
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.2, y: 0.2}), 2)), PresenceError)

		// One move may come early; a second early one is refused until the average catches up.
		yield* presence.move(MoveVisitor.make({x: 0.2, y: 0.2}), 1)
		yield* presence.move(MoveVisitor.make({x: 0.25, y: 0.25}), 1)
		assert.instanceOf(yield* Effect.flip(presence.move(MoveVisitor.make({x: 0.3, y: 0.3}), 1)), PresenceError)
		yield* TestClock.adjust('50 millis')
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.3}), 1)
	})
)

it.effect(
	'publishes at most one scene per 50 ms however often cursors move',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		yield* Effect.forEach(
			Array.range(1, 5),
			index => tab(presence, GuestKey.make(`00000000-0000-4000-8000-00000000001${index}`), index),
			{concurrency: 1, discard: true}
		)
		const before = yield* Ref.get(observer.read)
		// A second of five cursors each moving 20 times a second: 100 changes besides the wandering bots.
		yield* Effect.forEach(
			Array.range(0, 99),
			tick =>
				Effect.andThen(
					TestClock.adjust('10 millis'),
					presence.move(MoveVisitor.make({x: Number.increment(tick) / 100, y: 0.5}), 1 + (tick % 5))
				),
			{concurrency: 1, discard: true}
		)
		assert.isAtMost((yield* Ref.get(observer.read)) - before, 21)
	})
)

it.effect(
	'admits 128 guests and 256 sockets',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		yield* Effect.forEach(
			Array.range(0, 127),
			index =>
				tab(presence, GuestKey.make(`00000000-0000-4000-8000-${String.padStart(`${index}`, 12, '0')}`), 1000 + index),
			{concurrency: 1, discard: true}
		)
		assert.instanceOf(
			yield* Effect.flip(
				Stream.runHead(
					presence.join(
						JoinVisitor.make({
							at: Option.none(),
							color: '#da702c',
							key: GuestKey.make('00000000-0000-4000-8000-000000000999'),
							name: 'Overflow'
						}),
						5000
					)
				)
			),
			PresenceError
		)
		const shared = GuestKey.make('00000000-0000-4000-8000-000000000000')
		yield* Effect.forEach(Array.range(0, 127), index => tab(presence, shared, 2000 + index), {
			concurrency: 1,
			discard: true
		})
		assert.instanceOf(
			yield* Effect.flip(
				Stream.runHead(
					presence.join(JoinVisitor.make({at: Option.none(), color: '#da702c', key: shared, name: 'Extra tab'}), 5001)
				)
			),
			PresenceError
		)
	})
)

it.effect(
	'counts one visit on the first meaningful move across tabs and ignores joins and bots',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const seen = yield* Ref.make(0)
		yield* presence.visits.pipe(
			Stream.runForEach(() => Ref.update(seen, Number.increment)),
			Effect.forkScoped
		)
		yield* tab(presence, GUEST, 1)
		yield* tab(presence, GUEST, 2)
		yield* presence.move(MoveVisitor.make({x: 0.501, y: 0.5}), 1)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 0)
		yield* presence.move(MoveVisitor.make({x: 0.2, y: 0.3}), 1)
		yield* publish
		yield* presence.move(MoveVisitor.make({x: 0.7, y: 0.8}), 2)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 1)
	})
)

it.effect(
	'keeps bots moving with the clock while a room is occupied and resumes on the next meaningful move',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const reader = yield* tab(presence, GUEST, 1)
		yield* publish
		const first = (yield* reader.latest).bots
		yield* TestClock.adjust('1 second')
		const moved = yield* reader.latest
		assert.isTrue((yield* Ref.get(reader.read)) > 0)
		assert.notStrictEqual(
			pipe(
				moved.bots,
				Array.findFirst(bot => bot.id === 'server-alpha'),
				Option.map(Struct.get('x'))
			),
			pipe(
				first,
				Array.findFirst(bot => bot.id === 'server-alpha'),
				Option.map(Struct.get('x'))
			)
		)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 1)
		yield* publish
		assert.isTrue(at(reader.own, 0.3, 0.4)(yield* reader.latest))
	})
)
