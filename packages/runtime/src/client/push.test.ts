import {assert, it} from '@effect/vitest'

import {Boolean, Deferred, Effect, Option, PubSub, Queue, Ref, Stream, String, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The stand-in returns a transport failure without opening a socket.
import {RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {observePushTokens, observeVisibleActivityTargets} from './push.ts'

import type {ApnsToken} from '#shared/apns.ts'
import {AuthError} from '#shared/auth.ts'

const A = String.repeat(64)('a')
const B = String.repeat(64)('b')
const dropped = RpcClientError.RpcClientError.make({
	reason: Socket.SocketReadError.make({cause: 'The connection dropped'})
})
const refused = AuthError.make({error: 'access_denied', message: 'Access denied'})

const standIn = Effect.fnUntraced(function* () {
	const tokens = yield* Queue.unbounded<unknown>()
	const recoveries = yield* PubSub.unbounded<void>()
	const asked = yield* Queue.unbounded<ApnsToken>()
	const acknowledged = yield* Queue.unbounded<ApnsToken>()
	return {
		acknowledged,
		asked,
		recover: Effect.asVoid(PubSub.publish(recoveries, undefined)),
		send: (token: unknown) => Effect.asVoid(Queue.offer(tokens, token)),
		watch: (reply: (token: ApnsToken) => Effect.Effect<void, AuthError | RpcClientError.RpcClientError>) =>
			Stream.runForEach(
				observePushTokens(
					Stream.map(Stream.fromQueue(tokens), value => ({value})),
					Stream.fromPubSub(recoveries),
					Effect.fnUntraced(function* (token: ApnsToken) {
						yield* Queue.offer(asked, token)
						yield* reply(token)
					})
				),
				token => Effect.asVoid(Queue.offer(acknowledged, token))
			)
	}
})

it.effect(
	'ignores invalid and repeated tokens and retries four drops only on the next recovery',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const online = yield* Ref.make(false)
		yield* Effect.forkChild(
			phone.watch(() =>
				Effect.flatMap(Ref.get(online), Boolean.match({onFalse: () => Effect.fail(dropped), onTrue: () => Effect.void}))
			)
		)
		yield* phone.send(undefined)
		yield* phone.send('wrong')
		yield* phone.send(String.toUpperCase(A))
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* TestClock.adjust('2 seconds')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A, A, A])
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
		yield* Ref.set(online, true)
		yield* phone.send(A)
		yield* TestClock.adjust('1 minute')
		assert.isEmpty(yield* Queue.clear(phone.asked))
		yield* phone.recover
		assert.strictEqual(yield* Queue.take(phone.acknowledged), A)
		yield* phone.recover
		yield* phone.send(A)
		yield* TestClock.adjust('1 minute')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A])
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
	})
)

it.effect(
	'uses recovery at 1.8 seconds when the last retry fails at 1.9 seconds',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const count = yield* Ref.make(0)
		yield* Effect.forkChild(
			phone.watch(
				Effect.fnUntraced(function* () {
					const attempt = yield* Ref.getAndUpdate(count, n => n + 1)
					if (attempt === 3) yield* Effect.sleep('150 millis')
					if (attempt < 4) return yield* dropped
				})
			)
		)
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* TestClock.adjust('1800 millis')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A, A, A])
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
		yield* phone.recover
		yield* TestClock.adjust('100 millis')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A])
		assert.deepStrictEqual(yield* Queue.clear(phone.acknowledged), [A])
		yield* TestClock.adjust('2 minutes')
		assert.isEmpty(yield* Queue.clear(phone.asked))
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
	})
)

it.effect(
	'checks the same visible chapter on foreground for an Activity that arrived 100 milliseconds later',
	Effect.fnUntraced(function* () {
		const targets = yield* Queue.unbounded<Option.Option<string>>()
		const foreground = yield* Queue.unbounded<boolean>()
		const activity = yield* Ref.make(Option.none<string>())
		const checks = yield* Queue.unbounded<string>()
		yield* pipe(
			observeVisibleActivityTargets(Stream.fromQueue(targets), Stream.fromQueue(foreground)),
			Stream.runForEach(
				Effect.fnUntraced(function* (chapter: string) {
					yield* Ref.update(
						activity,
						Option.filter(current => current !== chapter)
					)
					yield* Queue.offer(checks, chapter)
				})
			),
			Effect.forkChild
		)
		yield* Queue.offer(foreground, true)
		yield* Queue.offer(targets, Option.some('manga:245'))
		assert.strictEqual(yield* Queue.take(checks), 'manga:245')
		yield* TestClock.adjust('100 millis')
		yield* Ref.set(activity, Option.some('manga:245'))
		yield* Queue.offer(foreground, false)
		yield* TestClock.adjust('1 second')
		assert.isTrue(Option.contains(yield* Ref.get(activity), 'manga:245'))
		assert.isEmpty(yield* Queue.clear(checks))
		yield* Queue.offer(foreground, true)
		yield* TestClock.adjust('1 millis')
		assert.deepStrictEqual(yield* Queue.clear(checks), ['manga:245'])
		assert.isTrue(Option.isNone(yield* Ref.get(activity)))
		yield* Queue.offer(foreground, true)
		yield* Queue.offer(targets, Option.some('manga:245'))
		yield* TestClock.adjust('1 millis')
		assert.isEmpty(yield* Queue.clear(checks))
	})
)

it.effect(
	'rotation replaces a slow request and ignores its old acknowledgement',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const oldAnswer = yield* Deferred.make<void>()
		yield* Effect.forkChild(
			phone.watch(token => Effect.asVoid(Effect.when(Deferred.await(oldAnswer), Effect.succeed(token === A))))
		)
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* phone.send(B)
		assert.strictEqual(yield* Queue.take(phone.acknowledged), B)
		yield* Deferred.succeed(oldAnswer, undefined)
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [B])
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
	})
)

it.effect(
	'registers A again when the device rotates from A to B and back before B answers',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const current = yield* Ref.make(Option.none<ApnsToken>())
		yield* Effect.forkChild(
			phone.watch(
				Effect.fnUntraced(function* (token: ApnsToken) {
					// The server changes its target before the reply arrives.
					yield* Ref.set(current, Option.some(token))
					if (token === B) yield* Effect.uninterruptible(Effect.sleep('2 seconds'))
				})
			)
		)
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.acknowledged), A)
		yield* phone.send(B)
		yield* TestClock.adjust('1100 millis')
		assert.isTrue(Option.contains(yield* Ref.get(current), B))
		yield* phone.send(A)
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A, B, A])
		assert.deepStrictEqual(yield* Queue.clear(phone.acknowledged), [A])
		assert.isTrue(Option.contains(yield* Ref.get(current), A))
	})
)

it.effect(
	'a refusal ends the lane until a new generation registers the same token',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const sessions = yield* Queue.unbounded<Option.Option<number>>()
		yield* Effect.forkChild(
			pipe(
				Stream.fromQueue(sessions),
				Stream.switchMap(
					Option.match({
						onNone: () => Stream.empty,
						onSome: generation =>
							Stream.fromEffectDrain(
								phone.watch(() =>
									Boolean.match(generation === 1, {onFalse: () => Effect.void, onTrue: () => Effect.fail(refused)})
								)
							)
					})
				),
				Stream.runDrain
			)
		)
		yield* Queue.offer(sessions, Option.some(1))
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* phone.recover
		yield* TestClock.adjust('1 minute')
		assert.isEmpty(yield* Queue.clear(phone.asked))
		yield* Queue.offer(sessions, Option.none())
		yield* Queue.offer(sessions, Option.some(2))
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.acknowledged), A)
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A])
	})
)
