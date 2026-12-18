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
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {TestClock} from 'effect/testing'

import type {Guest} from '@deslop/runtime/server/guests'
import {GuestId} from '@deslop/runtime/server/guests'
import {DEVELOPER, User, UserId} from '@deslop/runtime/shared/auth'

import {Presence} from './server.ts'

import type {Scene, VisitorId} from '#presence/contract.ts'
import {PREFERRED, ROOM_SIZE, Color, JoinVisitor, MoveVisitor, PresenceError, Visitor} from '#presence/contract.ts'

function guest(key: string, user: Option.Option<User> = Option.none()) {
	return {authAvailable: true, id: GuestId.make(key), user} satisfies Guest
}

const OBSERVER = guest('observer')
const GUEST = guest('a3b4c5d6e7')
const join = JoinVisitor.make({at: Option.none(), color: '#da702c', page: 'profile'})
const onCv = JoinVisitor.make({at: Option.none(), color: '#da702c', page: 'cv'})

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
const tab = Effect.fnUntraced(function* (
	presence: typeof Presence.Service,
	session: Guest | Stream.Stream<Guest>,
	connection: number,
	payload: JoinVisitor = join
) {
	const ready = yield* Deferred.make<Scene>()
	const seen = yield* SubscriptionRef.make<Option.Option<Scene>>(Option.none())
	const read = yield* Ref.make(0)

	const fiber = yield* presence
		.join(payload, connection, Stream.isStream(session) ? session : Stream.succeed(session))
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
				presence.join(
					JoinVisitor.make({at: Option.some(point), color: '#da702c', page: 'profile'}),
					7,
					Stream.succeed(GUEST)
				)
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
		const scene = yield* observer.until(next => Array.length(next.visitors) === 2)
		assert.notStrictEqual(first.own, observer.own)
		// The scene names the guest by its public id alone; the key stays with its tabs.
		assert.deepStrictEqual(
			Array.findFirst(scene.visitors, visitor => visitor.id === first.own),
			Option.some(
				Visitor.make({
					color: '#d0a215',
					github: false,
					id: first.own,
					name: 'Guest-a3b4c5',
					onCv: false,
					onProfile: true,
					x: 0.5,
					y: 0.5
				})
			)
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
			Option.some(
				Visitor.make({
					color: '#d0a215',
					github: false,
					id: first.own,
					name: 'Guest-a3b4c5',
					onCv: false,
					onProfile: true,
					x: 0.2,
					y: 0.3
				})
			)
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
			index => tab(presence, guest(`00000000-0000-4000-8000-00000000001${index}`), index),
			{concurrency: 1, discard: true}
		)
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
		assert.isAtMost((yield* Ref.get(observer.read)) - before, 21)
	})
)

it.effect(
	'admits 128 guests and 256 sockets',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		yield* Effect.forEach(
			Array.range(0, 127),
			index => tab(presence, guest(`00000000-0000-4000-8000-${String.padStart(`${index}`, 12, '0')}`), 1000 + index),
			{concurrency: 1, discard: true}
		)
		assert.instanceOf(
			yield* Effect.flip(Stream.runHead(presence.join(join, 5000, Stream.succeed(guest('overflow'))))),
			PresenceError
		)
		const shared = guest('00000000-0000-4000-8000-000000000000')
		yield* Effect.forEach(Array.range(0, 127), index => tab(presence, shared, 2000 + index), {
			concurrency: 1,
			discard: true
		})
		assert.instanceOf(
			yield* Effect.flip(Stream.runHead(presence.join(join, 5001, Stream.succeed(shared)))),
			PresenceError
		)
	})
)

it.effect(
	'counts one visit on the first meaningful move across tabs and ignores joins',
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
	'publishes nothing while the room is still, and the next meaningful move at once',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const reader = yield* tab(presence, GUEST, 1)
		yield* publish
		const before = yield* Ref.get(reader.read)
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* Ref.get(reader.read), before)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 1)
		yield* publish
		assert.isTrue(at(reader.own, 0.3, 0.4)(yield* reader.latest))
	})
)

it.effect(
	'never shows or counts the owner, whose own tabs still read the room',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const owner = User.make({admin: true, id: UserId.make('github:7'), name: 'owner'})
		const looking = yield* presence.looking.pipe(
			Stream.filter(found => Array.length(found.visitors) === 1),
			Stream.runHead,
			Effect.forkScoped
		)
		const own = yield* tab(presence, guest('owner-device', Option.some(owner)), 1)
		const visitor = yield* tab(presence, GUEST, 2)
		yield* publish
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 1)
		yield* publish
		assert.deepStrictEqual(Array.map((yield* own.latest).visitors, Struct.get('id')), [visitor.own])
		assert.deepStrictEqual(Array.map((yield* visitor.latest).visitors, Struct.get('id')), [visitor.own])
		const found = Option.getOrThrow(yield* Fiber.join(looking))
		assert.deepStrictEqual(Array.map(found.visitors, Struct.pick(['name', 'onCv', 'onProfile'])), [
			{name: 'Guest-a3b4c5', onCv: false, onProfile: true}
		])
	})
)

it.effect(
	'counts a reader of the printable CV without drawing a cursor, and one visitor with both pages open once',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const observer = yield* tab(presence, OBSERVER, 0)
		const cv = yield* tab(presence, GUEST, 1, onCv)
		yield* publish
		const reading = yield* observer.until(next => Array.length(next.visitors) === 2)
		assert.deepStrictEqual(
			pipe(reading.visitors, Array.findFirst(Visitor.withId(cv.own)), Option.map(Struct.pick(['onCv', 'onProfile']))),
			Option.some({onCv: true, onProfile: false})
		)

		// The same visitor opens the profile too: still one visitor, now on both pages.
		const profile = yield* tab(presence, GUEST, 2)
		assert.strictEqual(profile.own, cv.own)
		yield* publish
		const both = yield* observer.until(next =>
			Array.some(next.visitors, visitor => visitor.id === cv.own && visitor.onProfile)
		)
		assert.strictEqual(Array.length(both.visitors), 2)
		assert.isTrue(pipe(both.visitors, Array.findFirst(Visitor.withId(cv.own)), Option.exists(Struct.get('onCv'))))

		// Closing the CV leaves the visitor on the profile alone.
		yield* Fiber.interrupt(cv.fiber)
		yield* publish
		yield* observer.until(next =>
			Array.some(next.visitors, visitor => visitor.id === profile.own && !visitor.onCv && visitor.onProfile)
		)
	})
)

it.effect(
	'only a GitHub login supplied by Gateway can label a cursor, even when two sockets carry the same guest cookie',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const account = User.make({admin: false, id: UserId.make('github:7'), name: 'public-login'})
		const signed = yield* tab(presence, guest(GUEST.id, Option.some(account)), 1)
		const spoofed = yield* Schema.decodeUnknownEffect(JoinVisitor)({
			color: '#da702c',
			github: true,
			key: GUEST.id,
			name: account.name,
			page: 'profile'
		})
		const scene = Option.getOrThrow(yield* Stream.runHead(presence.join(spoofed, 2, Stream.succeed(GUEST))))
		assert.notStrictEqual(signed.own, scene.own)
		assert.deepStrictEqual(Array.map(scene.visitors, Struct.pick(['github', 'name'])), [
			{github: true, name: 'public-login'},
			{github: false, name: 'Guest-a3b4c5'}
		])
	})
)

it.effect(
	'keeps the developer, tailnet display names, placeholder names and email addresses out of public scenes',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		// The local developer is the admin, so the owner: never shown at all.
		const developer = Option.getOrThrow(
			yield* Stream.runHead(presence.join(join, 1, Stream.succeed(guest(GUEST.id, Option.some(DEVELOPER)))))
		)
		assert.deepStrictEqual(developer.visitors, [])
		for (const person of [
			User.make({admin: false, id: UserId.make('tailnet:example'), name: 'private'}),
			User.make({admin: false, id: UserId.make('github:3'), name: 'GitHub 3'}),
			User.make({admin: false, id: UserId.make('github:4'), name: 'private@example.test'})
		]) {
			const scene = Option.getOrThrow(
				yield* Stream.runHead(presence.join(join, 1, Stream.succeed(guest(GUEST.id, Option.some(person)))))
			)
			assert.deepStrictEqual(Array.map(scene.visitors, Struct.pick(['github', 'name'])), [
				{github: false, name: 'Guest-a3b4c5'}
			])
		}
	})
)

it.effect(
	'owner moves and unverified moves during an outage leave the next visitor’s alert available',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const seen = yield* Ref.make(0)
		yield* presence.visits.pipe(
			Stream.runForEach(() => Ref.update(seen, Number.increment)),
			Effect.forkScoped
		)
		const owner = User.make({admin: true, id: UserId.make('github:7'), name: 'owner'})
		yield* tab(presence, guest(GUEST.id, Option.some(owner)), 1)
		yield* tab(presence, {...OBSERVER, authAvailable: false}, 3)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 3)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 1)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 0)
		yield* tab(presence, GUEST, 2)
		yield* presence.move(MoveVisitor.make({x: 0.3, y: 0.4}), 2)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 1)
	})
)

it.effect(
	'releases the signed-in cursor before a socket rejoins as a guest after revocation',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const account = User.make({admin: false, id: UserId.make('github:7'), name: 'public-login'})
		const current = yield* SubscriptionRef.make(guest(GUEST.id, Option.some(account)))
		// Nothing in a still room yields to the joining fiber, so the test waits for its first scene before revoking.
		const started1 = yield* Deferred.make<void>()
		const scenes = yield* presence.join(join, 1, SubscriptionRef.changes(current)).pipe(
			Stream.tap(() => Deferred.succeed(started1, undefined)),
			Stream.changesWith((previous, next) => previous.own === next.own),
			Stream.take(2),
			Stream.runCollect,
			Effect.forkScoped
		)
		yield* Deferred.await(started1)
		yield* publish
		yield* SubscriptionRef.set(current, GUEST)
		yield* publish
		assert.deepStrictEqual(
			Array.map(yield* Fiber.join(scenes), scene => Array.map(scene.visitors, Struct.get('github'))),
			[[true], [false]]
		)
	})
)

it.effect(
	'shares one cursor across devices and sibling tabs for the same signed-in account without leaking private names',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const account = User.make({admin: false, id: UserId.make('github:7'), name: 'public-login'})
		const deviceOne = guest('device-one', Option.some(account))
		const deviceTwo = guest('device-two', Option.some(account))

		const first = yield* tab(presence, deviceOne, 1)
		const sibling = yield* tab(presence, deviceOne, 2)
		const secondDevice = yield* tab(presence, deviceTwo, 3)
		yield* publish

		assert.strictEqual(sibling.own, first.own)
		assert.strictEqual(secondDevice.own, first.own)
		const signedScene = yield* secondDevice.latest
		assert.deepStrictEqual(Array.map(signedScene.visitors, Struct.pick(['github', 'name'])), [
			{github: true, name: 'public-login'}
		])

		yield* Fiber.interrupt(first.fiber)
		yield* Fiber.interrupt(sibling.fiber)
		yield* presence.move(MoveVisitor.make({x: 0.65, y: 0.25}), 3)
		yield* publish
		assert.isTrue(at(first.own, 0.65, 0.25)(yield* secondDevice.latest))

		// Revoking one device releases only its slot on the account cursor and rejoins it as a separate guest.
		const revoking = yield* SubscriptionRef.make(deviceOne)
		// Nothing in a still room yields to the joining fiber, so the test waits for its first scene before revoking.
		const started6 = yield* Deferred.make<void>()
		const revokingScenes = yield* presence.join(join, 6, SubscriptionRef.changes(revoking)).pipe(
			Stream.tap(() => Deferred.succeed(started6, undefined)),
			Stream.changesWith((previous, next) => previous.own === next.own),
			Stream.take(2),
			Stream.runCollect,
			Effect.forkScoped
		)
		yield* Deferred.await(started6)
		yield* publish
		yield* SubscriptionRef.set(revoking, guest('device-one'))
		yield* publish
		const [beforeRevoke, afterRevoke] = yield* Fiber.join(revokingScenes)
		assert.strictEqual(beforeRevoke?.own, first.own)
		assert.notStrictEqual(afterRevoke?.own, first.own)
		assert.deepStrictEqual(Array.map(afterRevoke?.visitors ?? [], Struct.pick(['github', 'name'])), [
			{github: true, name: 'public-login'},
			{github: false, name: 'Guest-device'}
		])

		// A private account also merges across devices while keeping an anonymous public alias.
		const privateUser = User.make({admin: false, id: UserId.make('tailnet:example'), name: 'private'})
		const privateOne = yield* tab(presence, guest('priv-a1b2c3', Option.some(privateUser)), 4)
		const privateTwo = yield* tab(presence, guest('priv-d4e5f6', Option.some(privateUser)), 5)
		yield* publish
		assert.strictEqual(privateTwo.own, privateOne.own)
		const merged = yield* privateTwo.latest
		assert.deepStrictEqual(Array.map(merged.visitors, Struct.pick(['github', 'name'])), [
			{github: true, name: 'public-login'},
			{github: false, name: 'Guest-priv-a'}
		])

		yield* Fiber.interrupt(secondDevice.fiber)
		yield* Fiber.interrupt(privateOne.fiber)
		yield* Fiber.interrupt(privateTwo.fiber)
	})
)

it.effect(
	'assigns unique colours across visitors and reclaims freed colours',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const sharedPreference = JoinVisitor.make({at: Option.none(), color: PREFERRED[0], page: 'profile'})
		const first = yield* tab(presence, guest('visitor-1'), 1, sharedPreference)
		const second = yield* tab(presence, guest('visitor-2'), 2, sharedPreference)
		const third = yield* tab(presence, guest('visitor-3'), 3, sharedPreference)
		const fourth = yield* tab(presence, guest('visitor-4'), 4, sharedPreference)
		yield* publish

		const full = yield* fourth.latest
		const allColors = Array.map(full.visitors, Struct.get('color'))
		assert.strictEqual(Array.length(allColors), 4)
		assert.strictEqual(HashSet.size(HashSet.fromIterable(allColors)), 4)

		// Free one visitor's colour and verify the next visitor reclaims it instead of colliding.
		const freed = Option.getOrThrow(Array.findFirst(full.visitors, Visitor.withId(second.own))).color
		yield* Fiber.interrupt(second.fiber)
		yield* publish
		const replacement = yield* tab(presence, guest('visitor-5'), 5, sharedPreference)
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
		const overflow = yield* tab(presence, guest('visitor-6'), 6, sharedPreference)
		yield* publish
		const overflowScene = yield* overflow.latest
		assert.strictEqual(
			pipe(overflowScene.visitors, Array.map(Struct.get('color')), HashSet.fromIterable, HashSet.size),
			5
		)
		yield* Fiber.interrupt(first.fiber)
		yield* Fiber.interrupt(third.fiber)
		yield* Fiber.interrupt(fourth.fiber)
		yield* Fiber.interrupt(replacement.fiber)
		yield* Fiber.interrupt(overflow.fiber)
	})
)

it.effect(
	'keeps an anonymous cursor in place through a Gateway outage and counts only one visit',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const seen = yield* Ref.make(0)
		yield* presence.visits.pipe(
			Stream.runForEach(() => Ref.update(seen, Number.increment)),
			Effect.forkScoped
		)
		const current = yield* SubscriptionRef.make<Guest>(GUEST)
		const visitor = yield* tab(presence, SubscriptionRef.changes(current), 1)
		yield* presence.move(MoveVisitor.make({x: 0.2, y: 0.35}), 1)
		yield* publish
		yield* SubscriptionRef.set(current, {...GUEST, authAvailable: false})
		yield* publish
		assert.isTrue(at(visitor.own, 0.2, 0.35)(yield* visitor.latest))
		yield* presence.move(MoveVisitor.make({x: 0.8, y: 0.35}), 1)
		yield* SubscriptionRef.set(current, GUEST)
		yield* publish
		assert.isTrue(at(visitor.own, 0.8, 0.35)(yield* visitor.latest))
		yield* presence.move(MoveVisitor.make({x: 0.9, y: 0.35}), 1)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 1)
	})
)

it.effect(
	'removes and restores a verified name without resetting the pointer or sending another alert',
	Effect.fnUntraced(function* () {
		const presence = yield* room
		const seen = yield* Ref.make(0)
		yield* presence.visits.pipe(
			Stream.runForEach(() => Ref.update(seen, Number.increment)),
			Effect.forkScoped
		)
		const account = User.make({admin: false, id: UserId.make('github:8'), name: 'public-login'})
		const signed = guest(GUEST.id, Option.some(account))
		const current = yield* SubscriptionRef.make<Guest>(signed)
		const visitor = yield* tab(presence, SubscriptionRef.changes(current), 1)
		yield* presence.move(MoveVisitor.make({x: 0.32, y: 0.81}), 1)
		yield* publish
		yield* SubscriptionRef.set(current, {...GUEST, authAvailable: false})
		yield* publish
		const anonymous = yield* visitor.latest
		assert.isTrue(at(anonymous.own, 0.32, 0.81)(anonymous))
		assert.deepStrictEqual(Array.map(anonymous.visitors, Struct.get('name')), ['Guest-a3b4c5'])
		yield* presence.move(MoveVisitor.make({x: 0.35, y: 0.85}), 1)
		yield* SubscriptionRef.set(current, signed)
		yield* publish
		const recovered = yield* visitor.latest
		assert.isTrue(at(recovered.own, 0.35, 0.85)(recovered))
		assert.deepStrictEqual(Array.map(recovered.visitors, Struct.get('name')), ['public-login'])
		yield* presence.move(MoveVisitor.make({x: 0.52, y: 0.4}), 1)
		yield* publish
		assert.strictEqual(yield* Ref.get(seen), 1)
	})
)
