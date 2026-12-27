import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	Layer,
	Number,
	Option,
	Predicate,
	Queue,
	Stream,
	Struct
} from 'effect'

import {Headers} from 'effect/http'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- a session ages thirty days in its row, since the clock would run every minute between.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ENDED, CLIENT_HEADER} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'

import {CookieSession} from './contract.ts'
import {Sessions} from './server.ts'

import {machineCaller} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

// The test clock starts at zero and stands for the present.
function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

// The browsers signed in now.
const list = Sessions.use(sessions => sessions.list(Option.none()))

function order(rows: Effect.Success<typeof list>) {
	return Array.map(rows, row => [row.session.browser, row.current])
}

// A browser of the owner's, by the name it goes by.
function browser(name: string) {
	return {address: Option.none(), browser: name, name: 'owner-login', unclaimed: false}
}

const layer = Sessions.layer.pipe(
	Layer.provide(
		Layer.merge(
			ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'})),
			Layer.succeed(Origins, originsOn('example.test', 'gateway'))
		)
	),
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
			yield* TestClock.setTime(daysAgo(30))
			yield* sessions.create(browser('Firefox'))
			yield* sessions.create(browser('Safari'))
			const [first, second] = Array.map(yield* list, Struct.get('session'))
			if (Predicate.isUndefined(first) || Predicate.isUndefined(second)) return assert.fail('Expected two sessions')
			const ids = [first.id, second.id]
			yield* sessions.remove(first.id)
			const machine = yield* machineCaller(
				Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}),
				'Only this machine may verify sessions'
			)
			yield* TestClock.setTime(daysAgo(1))
			assert.deepStrictEqual(yield* sessions.active(machine, ids), [second.id])
			yield* TestClock.setTime(0)
			assert.deepStrictEqual(yield* sessions.active(machine, ids), [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'the hourly sweep deletes sessions idle past the expiry and keeps the rest',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			yield* TestClock.setTime(daysAgo(31))
			const expired = yield* sessions.create(browser('Safari'))
			yield* TestClock.setTime(daysAgo(29))
			const live = yield* sessions.create(browser('Safari'))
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
		'a session handed over in an address opens nothing after a minute, unless its app used it',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			yield* TestClock.setTime(daysAgo(29))
			const used = yield* sessions.create({...browser('Stash'), unclaimed: true})
			const left = yield* sessions.create({...browser('Safari'), unclaimed: true})
			yield* TestClock.adjust('59 seconds')
			assert.isTrue(Option.isSome(yield* sessions.current(used, 'verify')))
			yield* TestClock.adjust('1 second')
			assert.isTrue(Option.isNone(yield* sessions.current(left, 'use')))
			yield* TestClock.setTime(0)
			assert.isTrue(Option.isSome(yield* sessions.current(used, 'verify')))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a session of anyone but the owner runs out however often it is used',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			yield* TestClock.setTime(daysAgo(30))
			const secret = yield* sessions.create(browser('Safari'))
			yield* SqlClient.SqlClient.use(sql => sql`UPDATE ${sql(CookieSession.table)} SET userId = '2'`)
			yield* TestClock.setTime(daysAgo(10))
			assert.isTrue(Option.isSome(yield* sessions.current(secret, 'use')))
			yield* TestClock.setTime(0)
			assert.isTrue(Option.isNone(yield* sessions.current(secret, 'use')))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'verification extends the same lease without recording use, and both readers see use, revocation and expiry',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const first = yield* sessions.create(browser('Firefox'))
			yield* TestClock.adjust(Duration.millis(1))
			const second = yield* sessions.create(browser('Safari'))
			const a = sessions.list(Option.some(first))
			const b = sessions.list(Option.some(second))
			assert.deepStrictEqual(order(yield* a), [
				['Safari', false],
				['Firefox', true]
			])
			assert.deepStrictEqual(order(yield* b), [
				['Safari', true],
				['Firefox', false]
			])

			yield* TestClock.adjust('1 second')
			const glanced = yield* Effect.flatMap(sessions.current(first, 'glance'), Effect.fromOption)
			assert.deepStrictEqual(glanced.expiresAt, DateTime.add(glanced.createdAt, {days: 30}))
			const verified = yield* Effect.flatMap(sessions.current(first, 'verify'), Effect.fromOption)
			assert.deepStrictEqual(verified.lastActivityAt, Option.some(DateTime.makeUnsafe(0)))
			assert.deepStrictEqual(verified.expiresAt, DateTime.add(verified.createdAt, {days: 30, milliseconds: 1001}))

			yield* TestClock.adjust('1 second')
			assert.isTrue(Option.isSome(yield* sessions.current(first, 'use')))
			const used = yield* a
			// The newest stays first, whichever is used.
			assert.deepStrictEqual(order(used), [
				['Safari', false],
				['Firefox', true]
			])
			assert.deepStrictEqual(order(yield* b), [
				['Safari', true],
				['Firefox', false]
			])
			const active = yield* Effect.fromOption(Array.last(used))
			assert.deepStrictEqual(active.session.lastActivityAt, Option.some(DateTime.makeUnsafe(2001)))

			yield* sessions.forget(second)
			assert.deepStrictEqual(order(yield* a), [['Firefox', true]])
			assert.deepStrictEqual(order(yield* b), [['Firefox', false]])
			// Every session last seen a millisecond short of thirty days earlier.
			yield* SqlClient.SqlClient.use(
				sql =>
					sql`UPDATE ${sql(CookieSession.table)} SET expiresAt = expiresAt - ${Number.decrement(Duration.toMillis(Duration.days(30)))}`
			)
			assert.lengthOf(yield* list, 1)
			yield* TestClock.adjust(Duration.millis(1))
			assert.isTrue(Option.isNone(yield* sessions.current(first, 'use')))
			assert.deepStrictEqual(yield* a, [])
			assert.deepStrictEqual(yield* b, [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a use marks its hour of the last day, and a check marks none',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const secret = yield* sessions.create(browser('Safari'))
			const marks = Effect.fnUntraced(function* (purpose: IdentifyPurpose) {
				return (yield* Effect.flatMap(sessions.current(secret, purpose), Effect.fromOption)).activeHours
			})
			assert.strictEqual(yield* marks('use'), 0b1)
			yield* TestClock.adjust('3 hours')
			assert.strictEqual(yield* marks('verify'), 0b1)
			assert.strictEqual(yield* marks('use'), 0b1001)
			// The oldest hour leaves as a day has passed since it.
			yield* TestClock.adjust('21 hours')
			assert.strictEqual(yield* marks('use'), Number.increment(2 ** 21))
			yield* TestClock.adjust('2 days')
			assert.strictEqual(yield* marks('use'), 0b1)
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
		assert.deepStrictEqual<[Forged, string]>([true, outside.reason], [true, 'Refused'])
	})
)

it.layer(layer)(test =>
	test.effect(
		'apps are told once per committed change of access, and never of a check or a sign-in',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const sql = yield* SqlClient.SqlClient
			const machine = yield* machineCaller(Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}), 'Only this machine')
			const told = yield* Queue.unbounded<string>()
			yield* sessions.changes(machine).pipe(
				Stream.runForEach(change => Queue.offer(told, change)),
				Effect.forkScoped
			)
			// The first says the app is listening.
			assert.strictEqual(yield* Queue.take(told), ENDED)
			const secret = yield* sessions.create(browser('Firefox'))
			yield* sessions.current(secret, 'verify')
			const id = (yield* Effect.flatMap(sessions.current(secret, 'use'), Effect.fromOption)).id
			// An app told of a removal that is then undone would drop a browser that is still signed in.
			const held = yield* sessions.create(browser('Safari'))
			const kept = (yield* Effect.flatMap(sessions.current(held, 'verify'), Effect.fromOption)).id
			for (const end of [sessions.remove(kept), sessions.forget(held)]) {
				yield* end.pipe(Effect.andThen(Effect.fail('undone')), sql.withTransaction, Effect.flip)
			}
			yield* sessions.remove(id)
			assert.strictEqual(yield* Queue.take(told), ENDED)
			assert.isTrue(Option.isNone(yield* sessions.current(secret, 'verify')))
			// Asked again it already ended, and nobody has anything open.
			yield* Effect.flip(sessions.remove(id))
			yield* sessions.forget(secret)
			yield* sessions.forget(held)
			assert.strictEqual(yield* Queue.take(told), ENDED)
			assert.strictEqual(yield* Queue.size(told), 0)
		})
	)
)
