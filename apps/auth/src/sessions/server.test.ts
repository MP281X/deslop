import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Layer, Option, Queue, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import type {ListedSession} from './contract.ts'
import {Sessions} from './server.ts'

function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

function order(rows: readonly ListedSession[]) {
	return Array.map(rows, row => [row.browser, row.current])
}

const layer = pipe(
	Sessions.layer,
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
			if (first === undefined || second === undefined) return assert.fail('Expected two sessions')
			const ids = [first.id, second.id]
			yield* sessions.remove(first.id, user)
			yield* TestClock.adjust('29 days')
			assert.deepStrictEqual(yield* sessions.active(ids), [second.id])
			yield* TestClock.adjust('1 day')
			assert.deepStrictEqual(yield* sessions.active(ids), [])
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
			yield* TestClock.adjust(1)
			const second = yield* sessions.create(user, Option.none(), 'Safari')
			const a = yield* Queue.unbounded<readonly ListedSession[]>()
			const b = yield* Queue.unbounded<readonly ListedSession[]>()
			yield* pipe(
				sessions.watch(user, Option.some(first)),
				Stream.runForEach(rows => Queue.offer(a, rows)),
				Effect.forkScoped
			)
			yield* pipe(
				sessions.watch(user, Option.some(second)),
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
			assert.deepStrictEqual(order(yield* Queue.take(a)), [
				['Safari', false],
				['Firefox', true]
			])
			assert.deepStrictEqual(order(yield* Queue.take(b)), [
				['Safari', true],
				['Firefox', false]
			])

			yield* TestClock.adjust('1 second')
			yield* sessions.current(first, 'use')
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
			yield* TestClock.setTime(DateTime.toEpochMillis(active.expiresAt) - 1)
			assert.lengthOf(yield* sessions.list(user), 1)
			yield* TestClock.adjust(1)
			assert.isTrue(Option.isNone(yield* sessions.current(first, 'use')))
			assert.deepStrictEqual(yield* Queue.take(a), [])
			assert.deepStrictEqual(yield* Queue.take(b), [])
		})
	)
)
