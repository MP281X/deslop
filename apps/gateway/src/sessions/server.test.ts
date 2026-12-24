import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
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
	Struct,
	Tracer,
	pipe
} from 'effect'

import {Headers} from 'effect/http'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- a session ages thirty days in its row, since the clock would run every minute between.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'
import type {AccessChange, SessionId} from '@deslop/runtime/shared/auth'

import {CookieSession} from './contract.ts'
import type {ListedSession} from './contract.ts'
import {Sessions} from './server.ts'

import {RevokeId} from '#revokes/contract.ts'
import {machineCaller} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

// Every session last seen this much earlier. Moving the clock that far instead would run the minute's count for each minute between, seconds of work.
function aged(by: Duration.Duration) {
	return SqlClient.SqlClient.use(
		sql => sql`UPDATE ${sql(CookieSession.table)} SET lastSeenAt = lastSeenAt - ${Duration.toMillis(by)}`
	)
}

// The test clock starts at zero and stands for the present.
function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

// The browsers signed in now, as the page first lists them.
const list = Sessions.pipe(
	Effect.flatMap(sessions => Stream.runHead(sessions.watch(Option.none()))),
	Effect.flatMap(Effect.fromOption)
)

function order(rows: readonly ListedSession[]) {
	return Array.map(rows, row => [row.browser, row.current])
}

// A browser of the owner's, by the name it goes by.
function browser(name: string) {
	return {address: Option.none(), browser: name, name: 'owner-login'}
}

const layer = Sessions.layer.pipe(
	Layer.provide(
		Layer.merge(
			ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'})),
			Layer.succeed(
				Origins,
				Origins.of({
					app: new URL('https://gateway.example.test'),
					domain: Option.some({
						gateway: new URL('https://gateway.example.test'),
						traces: new URL('https://scope.example.test')
					})
				})
			)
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
			const [first, second] = yield* list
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
		'verification extends the same lease without recording use, and both readers see use, revocation and expiry',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const first = yield* sessions.create(browser('Firefox'))
			yield* TestClock.adjust(Duration.millis(1))
			const second = yield* sessions.create(browser('Safari'))
			const a = yield* Queue.unbounded<readonly ListedSession[]>()
			const b = yield* Queue.unbounded<readonly ListedSession[]>()
			yield* sessions.watch(Option.some(first)).pipe(
				Stream.runForEach(rows => Queue.offer(a, rows)),
				Effect.forkScoped
			)
			yield* sessions.watch(Option.some(second)).pipe(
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
			assert.isTrue(Option.isSome(yield* sessions.current(first, 'use')))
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
			yield* aged(Duration.subtract(Duration.days(30), Duration.millis(1)))
			assert.lengthOf(yield* list, 1)
			yield* TestClock.adjust(Duration.millis(1))
			assert.isTrue(Option.isNone(yield* sessions.current(first, 'use')))
			// Refused to the millisecond; an open page drops it at its next minute.
			yield* TestClock.adjust('1 minute')
			assert.deepStrictEqual(yield* Queue.take(a), [])
			assert.deepStrictEqual(yield* Queue.take(b), [])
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

// Each count of the live sessions as it ends, which comes a few turns after the change it follows.
class Counts extends Context.Service<Counts, Queue.Dequeue<void>>()('@deslop/gateway/sessions/server.test/Counts') {}

const layerCounts = Layer.unwrap(
	Effect.gen(function* () {
		const counts = yield* Queue.unbounded<void>()
		const tracer = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				const end = span.end.bind(span)
				span.end = (endTime, exit) => {
					end(endTime, exit)
					if (span.name === 'Sessions.count') Queue.offerUnsafe(counts, undefined)
				}
				return span
			}
		})
		return Layer.merge(Layer.succeed(Counts, counts), Layer.provide(layer, Layer.succeed(Tracer.Tracer, tracer)))
	})
)

it.layer(layerCounts)(test =>
	test.effect(
		'the live session gauge follows create, sign-out and expiry without the sweep',
		Effect.fnUntraced(function* () {
			const counts = yield* Counts
			const sessions = yield* Sessions
			const gauge = Metric.gauge('auth.sessions.active', {description: 'Live sessions now'})
			function counted(live: number) {
				return Stream.fromQueue(counts).pipe(
					Stream.mapEffect(() => Metric.value(gauge)),
					Stream.filter(state => state.value === live),
					Stream.runHead
				)
			}
			const kept = yield* sessions.create(browser('Safari'))
			const ended = yield* sessions.create(browser('Firefox'))
			yield* counted(2)
			yield* sessions.forget(ended)
			yield* counted(1)
			assert.isTrue(Option.isSome(yield* sessions.current(kept, 'use')))
			yield* aged(Duration.days(30))
			yield* TestClock.adjust('1 minute')
			yield* counted(0)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a revoked session stops at once, and only its own Undo brings it back, whole and in time',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const secret = yield* sessions.create({...browser('Safari'), address: Option.some('192.0.2.1')})
			const before = yield* list
			const id = Array.getUnsafe(before, 0).id
			const [first, second] = [
				{id, revoke: RevokeId.make('one')},
				{id, revoke: RevokeId.make('two')}
			] as const
			const live = Effect.map(sessions.current(secret, 'verify'), Option.isSome)

			yield* sessions.revoke(first)
			assert.isFalse(yield* live)
			yield* Effect.flip(sessions.restore(second))
			assert.isFalse(yield* live)
			yield* TestClock.adjust('14 minutes')
			yield* sessions.restore(first)
			// An Undo whose answer was lost is asked for again.
			yield* sessions.restore(first)
			assert.deepStrictEqual(yield* list, before)

			// The first revoke's Undo, still on offer in another tab, does nothing to the second.
			yield* sessions.revoke(second)
			yield* Effect.flip(sessions.restore(first))
			assert.isFalse(yield* live)
			yield* TestClock.adjust('15 minutes')
			yield* Effect.flip(sessions.restore(second))
			assert.isFalse(yield* live)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'Undo never brings back a session that ended for another reason meanwhile',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const reasons = {
				'also revoked in another tab': (id: SessionId) => sessions.revoke({id, revoke: RevokeId.make('other')}),
				'its lease ran out': () => TestClock.adjust('20 seconds'),
				'signed out from a notification': (id: SessionId) => sessions.remove(id),
				'signed out itself': (_id: SessionId, secret: string) => sessions.forget(secret)
			}
			for (const reason of Struct.keys(reasons)) {
				const secret = yield* sessions.create(browser(reason))
				if (reason === 'its lease ran out') {
					yield* aged(Duration.subtract(Duration.days(30), Duration.seconds(10)))
				}
				const [row] = yield* list
				if (Predicate.isUndefined(row)) return assert.fail('Expected a session')
				const revoked = {id: row.id, revoke: RevokeId.make(reason)}
				yield* sessions.revoke(revoked)
				yield* reasons[reason](row.id, secret)
				yield* Effect.flip(sessions.restore(revoked))
				assert.isTrue(Option.isNone(yield* sessions.current(secret, 'verify')), reason)
				assert.deepStrictEqual(yield* list, [], reason)
			}
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'apps are told once per committed change of access, by the session it touched, and never of a check or a sign-in',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const machine = yield* machineCaller(Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}), 'Only this machine')
			const told = yield* Queue.unbounded<Option.Option<AccessChange>>()
			yield* sessions.changes(machine).pipe(
				Stream.runForEach(change => Queue.offer(told, change)),
				Effect.forkScoped
			)
			// The first, empty one says the app is listening.
			assert.isTrue(Option.isNone(yield* Queue.take(told)))
			const next = pipe(Queue.take(told), Effect.flatMap(Effect.fromOption), Effect.map(Struct.get('sessions')))
			const secret = yield* sessions.create(browser('Firefox'))
			yield* sessions.current(secret, 'verify')
			const id = (yield* Effect.flatMap(sessions.current(secret, 'use'), Effect.fromOption)).id
			const revoked = {id, revoke: RevokeId.make('one')}

			yield* sessions.revoke(revoked)
			assert.deepStrictEqual(yield* next, [id])
			yield* sessions.restore(revoked)
			assert.deepStrictEqual(yield* next, [id])
			// Asked again it is already back, and nobody had anything open.
			yield* sessions.restore(revoked)
			yield* sessions.forget(secret)
			assert.deepStrictEqual(yield* next, [id])
			assert.strictEqual(yield* Queue.size(told), 0)
		})
	)
)
