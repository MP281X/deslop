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
	Stream,
	Struct
} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {CLIENT_HEADER, UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {EndIdleParams, type ListedSession} from './contract.ts'
import {Sessions} from './server.ts'

import {machineCaller} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

function order(rows: readonly ListedSession[]) {
	return Array.map(rows, row => [row.browser, row.current])
}

function counts(sessions: typeof Sessions.Service, user: UserId, range: TimeFrame) {
	return Effect.map(Stream.runHead(sessions.watch(user, Option.none(), range)), found =>
		found.pipe(
			Option.toArray,
			Array.flatten,
			Array.map(row => [row.requests, row.denied])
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
			yield* sessions.watch(user, Option.some(first), '24h').pipe(
				Stream.runForEach(rows => Queue.offer(a, rows)),
				Effect.forkScoped
			)
			yield* sessions.watch(user, Option.some(second), '24h').pipe(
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
			yield* TestClock.adjust('24 hours')
			yield* TestClock.adjust('1 minute')
			assert.strictEqual((yield* Queue.take(a))[0]?.requests, 0)
			assert.strictEqual((yield* Queue.take(b))[0]?.requests, 0)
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
		'counts requests per browser over the selected range until the session ends',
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
			assert.deepStrictEqual(yield* counts(sessions, user, '24h'), [[1, 0]])
			assert.deepStrictEqual(yield* counts(sessions, user, '7d'), [[3, 1]])
			assert.deepStrictEqual(yield* counts(sessions, user, '30d'), [[4, 1]])
			yield* sessions.remove(mine.id, user)
			assert.strictEqual((yield* Effect.flip(sessions.count(mine.id, true))).reason._tag, 'SignIn')
			assert.deepStrictEqual(yield* counts(sessions, user, '30d'), [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'ending idle sessions protects the caller, other accounts, new sessions and intervening requests',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const user = UserId.make('github:8')
			const other = UserId.make('github:9')
			const secret = yield* sessions.create(user, Option.none(), 'current')
			const own = yield* Effect.flatMap(sessions.current(secret, 'verify'), Effect.fromOption)
			const create = Effect.fnUntraced(function* (owner: UserId, name: string) {
				const key = yield* sessions.create(owner, Option.none(), name)
				return yield* Effect.flatMap(sessions.current(key, 'verify'), Effect.fromOption)
			})
			const idle = yield* create(user, 'idle')
			const busy = yield* create(user, 'busy')
			const theirs = yield* create(other, 'theirs')
			yield* sessions.count(idle.id, true)
			yield* TestClock.adjust('10 minutes')
			const input = EndIdleParams.make({ids: [own.id, idle.id, theirs.id], range: '10m'})
			yield* sessions.endIdle(input, user, Option.some(secret))
			assert.lengthOf(yield* sessions.list(user), 3)
			yield* TestClock.adjust('1 minute')
			yield* create(user, 'new')
			yield* sessions.count(busy.id, false)
			yield* sessions.endIdle(
				EndIdleParams.make({ids: [...input.ids, busy.id], range: input.range}),
				user,
				Option.some(secret)
			)
			assert.sameMembers(Array.map(yield* sessions.list(user), Struct.get('browser')), ['current', 'busy', 'new'])
			assert.lengthOf(yield* sessions.list(other), 1)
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
