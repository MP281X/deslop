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
	Redacted,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Headers} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {CLIENT_HEADER, ENDED, Member, SessionsAsked, UserId} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'

import {CookieSession} from './contract.ts'
import {Sessions} from './server.ts'

import {Impersonations} from '#impersonations/server.ts'
import {Machine} from '#machine/server.ts'
import type {AppCall} from '#machine/server.ts'
import {adminOf} from '#people/admin.ts'
import {People} from '#people/server.ts'

const OWNER = UserId.make('github:1')
const LENA = UserId.make('github:7')

// The test clock starts at zero and stands for the present.
function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

// An app on this machine calling, but for what else it says.
const called = Effect.fnUntraced(function* (said: Readonly<Record<string, string>>) {
	const machine = yield* Machine
	const headers = Headers.fromInput({authorization: 'Bearer key', [CLIENT_HEADER]: '127.0.0.1', ...said})
	return yield* machine.app(headers, 'Only this machine')
})
const layerMachine = Layer.provide(
	Layer.effect(Machine, Machine.make(Redacted.make('key'))),
	Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {})
)

// The browsers signed in now.
const list = Sessions.use(sessions => sessions.list(OWNER, Option.none()))

// One browser's session as it is kept, by its secret.
const kept = Effect.fnUntraced(function* (secret: string) {
	const rows = yield* (yield* Sessions).list(OWNER, Option.some(secret))
	return yield* pipe(rows, Array.findFirst(Struct.get('current')), Option.map(Struct.get('session')), Effect.fromOption)
})

function order(rows: Effect.Success<typeof list>) {
	return Array.map(rows, row => [row.session.browser, row.current])
}

// A browser of the owner's, by the name it goes by.
function browser(name: string) {
	return {
		address: Option.none(),
		browser: name,
		mark: Option.none(),
		name: 'owner-login',
		unclaimed: false,
		userId: OWNER
	}
}

const layer = Layer.merge(Sessions.layer, layerMachine).pipe(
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
			yield* sessions.remove(OWNER, first.id)
			const app = yield* called({})
			yield* TestClock.setTime(daysAgo(1))
			// In the copy of somebody else the owner's phone is never told anything.
			assert.deepStrictEqual(
				yield* sessions.active(app, SessionsAsked.make({person: Option.some(LENA), sessions: ids})),
				[]
			)
			assert.deepStrictEqual(yield* sessions.active(app, SessionsAsked.make({person: Option.none(), sessions: ids})), [
				second.id
			])
			yield* TestClock.setTime(0)
			assert.deepStrictEqual(
				yield* sessions.active(app, SessionsAsked.make({person: Option.none(), sessions: ids})),
				[]
			)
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
		'a session of somebody Gateway knows nothing of runs out however often it is used',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			yield* TestClock.setTime(daysAgo(30))
			const secret = yield* sessions.create(browser('Safari'))
			yield* SqlClient.SqlClient.use(sql => sql`UPDATE ${sql(CookieSession.table)} SET userId = 'github:2'`)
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
			const a = sessions.list(OWNER, Option.some(first))
			const b = sessions.list(OWNER, Option.some(second))
			assert.deepStrictEqual(order(yield* a), [
				['Safari', false],
				['Firefox', true]
			])
			assert.deepStrictEqual(order(yield* b), [
				['Safari', true],
				['Firefox', false]
			])

			yield* TestClock.adjust('1 second')
			yield* sessions.current(first, 'glance')
			const glanced = yield* kept(first)
			assert.deepStrictEqual(glanced.expiresAt, DateTime.add(glanced.createdAt, {days: 30}))
			yield* sessions.current(first, 'verify')
			const verified = yield* kept(first)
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
				yield* sessions.current(secret, purpose)
				return (yield* kept(secret)).activeHours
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

it.layer(
	Layer.provideMerge(Layer.provide(People.layer, Layer.mock(Impersonations, {endAs: () => Effect.void})), layer)
)(test =>
	test.effect(
		'someone else’s browser lasts a month while they wait and as the admin’s once approved, and they have twenty at most',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const people = yield* People
			const admin = yield* adminOf(Member.make({id: OWNER, kind: 'admin', name: 'owner-login'}))
			const theirs = {...browser('Safari'), name: 'lena', userId: LENA}
			yield* people.ask({id: LENA, name: 'lena', networks: ['203.0.113.4']})
			yield* TestClock.setTime(daysAgo(30))
			// Handed to an app in an address, whose first use keeps it for as long as anyone may wait.
			const early = yield* sessions.create({...theirs, unclaimed: true})
			assert.isTrue(Option.isSome(yield* sessions.current(early, 'use')))
			yield* TestClock.setTime(daysAgo(1))
			assert.isTrue(Option.isSome(yield* sessions.current(early, 'use')))
			// Approved, each use starts the month over.
			const secret = yield* sessions.create(theirs)
			yield* TestClock.setTime(0)
			assert.isTrue(Option.isNone(yield* sessions.current(early, 'use')))
			yield* people.decide(admin, LENA, 'approve')
			assert.isTrue(Option.isSome(yield* sessions.current(secret, 'use')))
			yield* TestClock.setTime(daysAgo(-29.5))
			assert.isTrue(Option.isSome(yield* sessions.current(secret, 'use')))

			const own = yield* sessions.create(browser('Safari'))
			const [admins] = yield* sessions.list(OWNER, Option.some(own))
			if (Predicate.isUndefined(admins)) return assert.fail('Expected the admin’s session')
			yield* Effect.flip(sessions.remove(LENA, admins.session.id))
			assert.isTrue(Option.isSome(yield* sessions.current(own, 'verify')))
			for (const _ of Array.range(1, 20)) yield* sessions.create(theirs)
			assert.isTrue(Option.isNone(yield* sessions.current(secret, 'verify')))
			assert.lengthOf(yield* sessions.list(LENA, Option.none()), 20)
			assert.isTrue(Option.isSome(yield* sessions.current(own, 'verify')))
		})
	)
)

// `true` only while the compiler refuses an AppCall that Machine did not make; one it accepts, or one an upgrade turns `any`, stops this file compiling.
type Forged = [Record<symbol, true>] extends [AppCall] ? false : true

it.layer(layerMachine)(test =>
	test.effect(
		'only an app on this machine gets the proof the machine-only answers take',
		Effect.fnUntraced(function* () {
			const outside = yield* Effect.flip(called({[CLIENT_HEADER]: '100.64.0.1'}))
			assert.deepStrictEqual<[Forged, string]>([true, outside.reason], [true, 'Refused'])
			// One here without the key is an app of another release or a fetch of ours: never a refusal, which would end what people have open.
			assert.strictEqual((yield* Effect.flip(called({authorization: ''}))).reason, 'Unavailable')
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'apps are told once per committed change of access, and never of a check or a sign-in',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const sql = yield* SqlClient.SqlClient
			const app = yield* called({})
			const told = yield* Queue.unbounded<string>()
			yield* sessions.changes(app).pipe(
				Stream.runForEach(change => Queue.offer(told, change)),
				Effect.forkScoped
			)
			// The first says the app is listening.
			assert.strictEqual(yield* Queue.take(told), ENDED)
			const secret = yield* sessions.create(browser('Firefox'))
			yield* sessions.current(secret, 'verify')
			yield* sessions.current(secret, 'use')
			const id = (yield* kept(secret)).id
			// An app told of a removal that is then undone would drop a browser that is still signed in.
			const held = yield* sessions.create(browser('Safari'))
			yield* sessions.current(held, 'verify')
			const other = (yield* kept(held)).id
			for (const end of [sessions.remove(OWNER, other), sessions.forget(held)]) {
				yield* end.pipe(Effect.andThen(Effect.fail('undone')), sql.withTransaction, Effect.flip)
			}
			yield* sessions.remove(OWNER, id)
			assert.strictEqual(yield* Queue.take(told), ENDED)
			assert.isTrue(Option.isNone(yield* sessions.current(secret, 'verify')))
			// Asked again it already ended, and nobody has anything open.
			yield* Effect.flip(sessions.remove(OWNER, id))
			yield* sessions.forget(secret)
			yield* sessions.forget(held)
			assert.strictEqual(yield* Queue.take(told), ENDED)
			assert.strictEqual(yield* Queue.size(told), 0)
		})
	)
)
