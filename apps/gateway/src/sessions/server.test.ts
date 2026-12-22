import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Number,
	Array,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	Layer,
	Metric,
	Option,
	Predicate,
	Queue,
	Result,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {CLIENT_HEADER, SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {AccessChange} from '@deslop/runtime/shared/auth'
import {RevokeId} from '@deslop/runtime/shared/identity'
import type {ListedSession} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {LiveSession} from './contract.ts'
import type {SessionAct} from './contract.ts'
import {Sessions, readable, whileOpen} from './server.ts'

import {machineCaller} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

function order(rows: readonly ListedSession[]) {
	return Array.map(rows, row => [row.browser, row.current])
}

function counts(sessions: typeof Sessions.Service, user: UserId, range: TimeFrame) {
	return Effect.map(Stream.runHead(sessions.requests(user, range)), found =>
		found.pipe(
			Option.toArray,
			Array.flatten,
			Array.map(row => [row.allowed, row.denied])
		)
	)
}

const layer = Sessions.layer.pipe(
	Layer.provideMerge(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		)
	),
	Layer.provide(NodeCrypto.layer),
	Layer.provide(NodeServices.layer)
)

it.layer(layer)(test =>
	test.effect(
		'checking push sessions keeps the original lease and skips a revoked session',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:5')
			yield* sessions.create(user, Option.none(), 'Firefox')
			yield* sessions.create(user, Option.none(), 'Safari')
			const [first, second] = yield* sessions.list(user)
			if (Predicate.isUndefined(first) || Predicate.isUndefined(second)) return assert.fail('Expected two sessions')
			const ids = [first.id, second.id]
			yield* sessions.remove(first.id, user)
			const machine = yield* machineCaller(
				Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}),
				'Only this machine may verify sessions'
			)
			yield* TestClock.adjust('29 days')
			assert.deepStrictEqual(yield* sessions.active(machine, ids), [second.id])
			yield* TestClock.adjust('1 day')
			assert.deepStrictEqual(yield* sessions.active(machine, ids), [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'the hourly sweep deletes sessions idle past the expiry and keeps the rest',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			// The test clock starts at zero and stands for the present; going back sleeps no fiber.
			yield* TestClock.setTime(daysAgo(31))
			const expired = yield* sessions.create(UserId.make('github:2'), Option.none(), 'Safari')
			yield* TestClock.setTime(daysAgo(29))
			const live = yield* sessions.create(UserId.make('github:3'), Option.none(), 'Safari')
			yield* TestClock.setTime(0)
			yield* TestClock.adjust('1 hour')
			// Back on the day the live one was made, both would still be in time: only a deleted session is refused.
			yield* TestClock.setTime(daysAgo(29))
			assert.isTrue(Option.isNone(yield* sessions.current(expired, 'verify')))
			assert.isTrue(Option.isSome(yield* sessions.current(live, 'verify')))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'verification extends the same lease without recording use, and both readers see use, revocation and expiry',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:4')
			const first = yield* sessions.create(user, Option.none(), 'Firefox')
			yield* TestClock.adjust(Duration.millis(1))
			const second = yield* sessions.create(user, Option.none(), 'Safari')
			const a = yield* Queue.unbounded<readonly ListedSession[]>()
			const b = yield* Queue.unbounded<readonly ListedSession[]>()
			yield* sessions.watch(user, Option.some(first)).pipe(
				Stream.runForEach(rows => Queue.offer(a, rows)),
				Effect.forkScoped
			)
			yield* sessions.watch(user, Option.some(second)).pipe(
				Stream.runForEach(rows => Queue.offer(b, rows)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(order(yield* Queue.take(a)), [
				['Safari', false],
				['Firefox', true]
			])
			assert.deepStrictEqual(order(yield* Queue.take(b)), [
				['Safari', true],
				['Firefox', false]
			])

			yield* TestClock.adjust('1 second')
			const verified = yield* Effect.flatMap(sessions.current(first, 'verify'), Effect.fromOption)
			assert.deepStrictEqual(verified.lastActivityAt, Option.some(DateTime.makeUnsafe(0)))
			assert.deepStrictEqual(verified.lastSeenAt, DateTime.makeUnsafe(1001))
			for (const queue of [a, b]) {
				const renewed = yield* pipe(
					yield* Queue.take(queue),
					Array.findFirst(row => row.id === verified.id),
					Effect.fromOption
				)
				assert.deepStrictEqual(renewed.lastSeenAt, verified.lastSeenAt)
				assert.deepStrictEqual(renewed.lastActivityAt, verified.lastActivityAt)
			}

			yield* TestClock.adjust('1 second')
			const request = yield* Effect.flatMap(sessions.current(first, 'use'), Effect.fromOption)
			yield* sessions.count(request.id, true)
			const used = yield* Queue.take(a)
			assert.deepStrictEqual(order(used), [
				['Firefox', true],
				['Safari', false]
			])
			assert.deepStrictEqual(order(yield* Queue.take(b)), [
				['Firefox', false],
				['Safari', true]
			])
			const active = yield* Effect.fromOption(Array.head(used))
			assert.deepStrictEqual(active.lastActivityAt, Option.some(DateTime.makeUnsafe(2001)))

			yield* sessions.forget(second)
			assert.deepStrictEqual(order(yield* Queue.take(a)), [['Firefox', true]])
			assert.deepStrictEqual(order(yield* Queue.take(b)), [['Firefox', false]])
			yield* TestClock.setTime(
				Number.decrement(
					DateTime.toEpochMillis(Option.getOrThrow(active.lastActivityAt)) + Duration.toMillis(Duration.days(30))
				)
			)
			assert.lengthOf(yield* sessions.list(user), 1)
			yield* TestClock.adjust(Duration.millis(1))
			assert.isTrue(Option.isNone(yield* sessions.current(first, 'use')))
			assert.deepStrictEqual(yield* Queue.take(a), [])
			assert.deepStrictEqual(yield* Queue.take(b), [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'requests are counted per session and minute, summed into the slots of a range, and leave with their session',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:6')
			const other = UserId.make('github:7')
			yield* TestClock.setTime(daysAgo(10))
			yield* sessions.create(user, Option.none(), 'Safari')
			yield* sessions.create(other, Option.none(), 'Firefox')
			const [mine] = yield* sessions.list(user)
			const [theirs] = yield* sessions.list(other)
			if (Predicate.isUndefined(mine) || Predicate.isUndefined(theirs)) return assert.fail('Expected a session each')
			yield* sessions.count(mine.id, true)
			yield* sessions.count(theirs.id, true)
			yield* TestClock.setTime(daysAgo(2))
			yield* sessions.count(mine.id, true)
			yield* sessions.count(mine.id, false)
			yield* TestClock.setTime(Duration.toMillis(Duration.hours(5)))
			yield* sessions.count(mine.id, true)
			const day = Array.flatten(Option.toArray(yield* Stream.runHead(sessions.requests(user, '24h'))))
			const week = Array.flatten(Option.toArray(yield* Stream.runHead(sessions.requests(user, '7d'))))
			const month = Array.flatten(Option.toArray(yield* Stream.runHead(sessions.requests(user, '30d'))))
			assert.deepStrictEqual(
				Array.map(day, row => [row.allowed, row.denied]),
				[[1, 0]]
			)
			assert.deepStrictEqual(
				Array.map(week, row => [row.allowed, row.denied]),
				[
					[1, 1],
					[1, 0]
				]
			)
			assert.deepStrictEqual(
				Array.map(month, row => [row.allowed, row.denied]),
				[
					[1, 0],
					[1, 1],
					[1, 0]
				]
			)
			yield* sessions.remove(mine.id, user)
			assert.strictEqual((yield* Effect.flip(sessions.count(mine.id, true))).reason._tag, 'SignIn')
			assert.deepStrictEqual(Array.flatten(Option.toArray(yield* Stream.runHead(sessions.requests(user, '30d')))), [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'minutes of an hour stay apart over the last hour and add up over the last day',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:8')
			yield* TestClock.setTime(Duration.toMillis(Duration.hours(5)))
			yield* sessions.create(user, Option.none(), 'Safari')
			const [mine] = yield* sessions.list(user)
			if (Predicate.isUndefined(mine)) return assert.fail('Expected a session')
			yield* sessions.count(mine.id, true)
			yield* TestClock.adjust('3 minutes')
			yield* sessions.count(mine.id, true)
			yield* sessions.count(mine.id, false)
			assert.deepStrictEqual(yield* counts(sessions, user, '10m'), [
				[1, 0],
				[1, 1]
			])
			assert.deepStrictEqual(yield* counts(sessions, user, '1h'), [
				[1, 0],
				[1, 1]
			])
			assert.deepStrictEqual(yield* counts(sessions, user, '24h'), [[2, 1]])
		})
	)
)

// `true` only while the compiler refuses a Machine that machineCaller did not make; one it accepts, or one an upgrade turns `any`, stops this file compiling.
type Forged = [Record<symbol, true>] extends [Machine] ? false : true

it.effect(
	'only an app on this machine gets the proof the machine-only answers take',
	Effect.fnUntraced(function* () {
		const outside = yield* Effect.flip(
			machineCaller(Headers.fromInput({[CLIENT_HEADER]: '100.64.0.1'}), 'Only this machine may verify sessions')
		)
		assert.deepStrictEqual<[Forged, string]>([true, outside.reason._tag], [true, 'Refused'])
	})
)

it.layer(layer)(test =>
	test.effect(
		'the live session gauge follows create, sign-out and expiry without the sweep',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const gauge = Metric.gauge('auth.sessions.active', {description: 'Live sessions now'})
			function live() {
				return Effect.yieldNow.pipe(Effect.andThen(Metric.value(gauge)), Effect.map(Struct.get('value')))
			}
			const user = UserId.make('github:9')
			const kept = yield* sessions.create(user, Option.none(), 'Safari')
			const ended = yield* sessions.create(user, Option.none(), 'Firefox')
			assert.strictEqual(yield* live(), 2)
			yield* sessions.forget(ended)
			assert.strictEqual(yield* live(), 1)
			assert.isTrue(Option.isSome(yield* sessions.current(kept, 'use')))
			yield* TestClock.adjust('30 days')
			assert.strictEqual(yield* live(), 0)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a revoked session stops at once, and only whoever revoked it brings it back, whole and in time',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const person = UserId.make('github:20')
			const admin = UserId.make('github:21')
			const secret = yield* sessions.create(person, Option.some('192.0.2.1'), 'Safari')
			const before = yield* sessions.list(person)
			const id = pipe(before, Array.map(Struct.get('id')), Array.join(''))
			const act = {by: admin, id: SessionId.make(id), person}
			const first = RevokeId.make('one')
			const second = RevokeId.make('two')
			const live = Effect.map(sessions.current(secret, 'verify'), Option.isSome)

			yield* sessions.revoke(act, Option.some(first))
			assert.isFalse(yield* live)
			assert.strictEqual((yield* Effect.flip(sessions.count(id, true))).reason._tag, 'SignIn')
			// Not its own person, another admin, or an id under someone else's name.
			for (const other of [{by: person}, {by: UserId.make('github:22')}, {person: admin}]) {
				yield* Effect.flip(sessions.restore({...act, ...other}, first))
			}
			assert.isFalse(yield* live)
			yield* TestClock.adjust('29 seconds')
			yield* sessions.restore(act, first)
			// An Undo whose answer was lost is asked for again.
			yield* sessions.restore(act, first)
			assert.deepStrictEqual(yield* sessions.list(person), before)

			// The first revoke's Undo, still on offer in another tab, does nothing to the second.
			yield* sessions.revoke(act, Option.some(second))
			yield* Effect.flip(sessions.restore(act, first))
			assert.isFalse(yield* live)
			yield* TestClock.adjust('30 seconds')
			yield* Effect.flip(sessions.restore(act, second))
			assert.isFalse(yield* live)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a page still open stops the moment its own session ends, however it ends, and no other does',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:12')
			const [revoked, signedOut, kept] = yield* Effect.all(
				[
					sessions.create(user, Option.none(), 'Firefox'),
					sessions.create(user, Option.none(), 'Safari'),
					sessions.create(user, Option.none(), 'Chrome')
				],
				{concurrency: 1}
			)
			const started = yield* Queue.unbounded<string>()
			const stopped = yield* Queue.unbounded<string>()
			for (const secret of [revoked, signedOut, kept, 'opens nothing']) {
				yield* whileOpen(sessions.open(secret), pipe(started, Queue.offer(secret), Effect.andThen(Effect.never))).pipe(
					Effect.catchTag('AuthError', () => Queue.offer(stopped, secret)),
					Effect.forkScoped
				)
			}
			assert.strictEqual((yield* Queue.takeN(started, 4)).length, 4)
			const row = yield* Effect.flatMap(sessions.current(revoked, 'use'), Effect.fromOption)
			yield* sessions.revoke({by: user, id: row.id, person: user}, Option.none())
			assert.strictEqual(yield* Queue.take(stopped), revoked)
			yield* sessions.forget(signedOut)
			assert.strictEqual(yield* Queue.take(stopped), signedOut)
			assert.isTrue(Option.isSome(yield* sessions.current(kept, 'use')))
			assert.strictEqual(yield* Queue.size(stopped), 0)
			yield* sessions.forgetPerson(user, {removed: true})
			assert.strictEqual(yield* Queue.take(stopped), kept)
			// What opened no session to begin with goes on.
			assert.strictEqual(yield* Queue.size(stopped), 0)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a session that ends while its page is still being let in stops it too',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const secret = yield* sessions.create(UserId.make('github:13'), Option.none(), 'Firefox')
			const asked = Effect.andThen(sessions.forget(secret), Effect.never)
			assert.isTrue(Result.isFailure(yield* Effect.result(whileOpen(sessions.open(secret), asked))))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'Undo never brings back a session that ended for another reason meanwhile',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const person = UserId.make('github:30')
			const admin = UserId.make('github:31')
			const reasons = {
				'also revoked by an admin': (act: SessionAct) =>
					sessions.revoke({...act, by: admin}, Option.some(RevokeId.make('admin'))),
				'also revoked by an app from before Undo': (act: SessionAct) => sessions.revoke(act, Option.none()),
				'also revoked in another tab': (act: SessionAct) => sessions.revoke(act, Option.some(RevokeId.make('other'))),
				'its lease ran out': () => TestClock.adjust('20 seconds'),
				'signed out from a notification': (act: SessionAct) => sessions.remove(act.id, person),
				'signed out itself': (_act: SessionAct, secret: string) => sessions.forget(secret),
				'the person lost access': () => sessions.forgetPerson(person, {removed: true})
			}
			for (const reason of Struct.keys(reasons)) {
				const secret = yield* sessions.create(person, Option.none(), reason)
				if (reason === 'its lease ran out') {
					yield* TestClock.adjust(Duration.subtract(Duration.days(30), Duration.seconds(10)))
				}
				const [row] = yield* sessions.list(person)
				if (Predicate.isUndefined(row)) return assert.fail('Expected a session')
				const act = {by: person, id: row.id, person}
				yield* sessions.revoke(act, Option.some(RevokeId.make(reason)))
				yield* reasons[reason](act, secret)
				yield* Effect.flip(sessions.restore(act, RevokeId.make(reason)))
				assert.isTrue(Option.isNone(yield* sessions.current(secret, 'verify')), reason)
				assert.deepStrictEqual(yield* sessions.list(person), [], reason)
			}
		})
	)
)

it.effect(
	'a stored row that does not read hides only itself',
	Effect.fnUntraced(function* () {
		const rows = yield* readable(LiveSession, [
			{lastActivityAt: 1, userId: 'github:40'},
			{lastActivityAt: 9e15, userId: 'github:40'},
			{lastActivityAt: 2, userId: 'github:41'}
		])
		assert.deepStrictEqual(Array.map(rows, Struct.get('userId')), ['github:40', 'github:41'])
	})
)

it.layer(layer)(test =>
	test.effect(
		'apps are told once per committed change of access, by whom it touched, and never of a check or a sign-in',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const person = UserId.make('github:40')
			const machine = yield* machineCaller(Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}), 'Only this machine')
			const told = yield* Queue.unbounded<Option.Option<AccessChange>>()
			yield* sessions.changes(machine).pipe(
				Stream.runForEach(change => Queue.offer(told, change)),
				Effect.forkScoped
			)
			// The first, empty one says the app is listening.
			assert.isTrue(Option.isNone(yield* Queue.take(told)))
			const next = pipe(
				Queue.take(told),
				Effect.flatMap(Effect.fromOption),
				Effect.map(change => ({
					person: Option.isSome(change.person),
					sessions: Array.sort(change.sessions, String.Order)
				}))
			)
			const secret = yield* sessions.create(person, Option.none(), 'Firefox')
			yield* sessions.current(secret, 'verify')

			const id = (yield* Effect.flatMap(sessions.current(secret, 'use'), Effect.fromOption)).id
			yield* sessions.count(id, true)
			const act = {by: person, id, person}

			yield* sessions.revoke(act, Option.some(RevokeId.make('one')))
			assert.deepStrictEqual(yield* next, {person: false, sessions: [id]})
			yield* sessions.restore(act, RevokeId.make('one'))
			assert.deepStrictEqual(yield* next, {person: false, sessions: [id]})
			// Asked again it is already back, and nobody had anything open.
			yield* sessions.restore(act, RevokeId.make('one'))
			yield* sessions.forgetPerson(UserId.make('github:41'), {removed: false})

			yield* sessions.create(person, Option.none(), 'Safari')
			const both = pipe(yield* sessions.list(person), Array.map(Struct.get('id')), Array.sort(String.Order))
			yield* sessions.forgetPerson(person, {removed: true})
			assert.deepStrictEqual(yield* next, {person: true, sessions: both})
			assert.strictEqual(yield* Queue.size(told), 0)
		})
	)
)
