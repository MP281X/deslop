import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Option, Queue, Ref, Stream, String} from 'effect'

import {RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {observePushTokens} from './push.ts'

import type {ApnsToken} from '#shared/apns.ts'
import {AuthError, AuthReason} from '#shared/auth.ts'

const A = String.repeat('a', 64)
const B = String.repeat('b', 64)
const dropped = RpcClientError.RpcClientError.make({
	reason: Socket.SocketReadError.make({cause: 'The connection dropped'})
})
const refused = AuthError.make({message: 'Access denied', reason: AuthReason.cases.Refused.make({})})

const standIn = Effect.fnUntraced(function* () {
	const tokens = yield* Queue.unbounded<unknown>()
	const asked = yield* Queue.unbounded<ApnsToken>()
	const acknowledged = yield* Queue.unbounded<ApnsToken>()
	return {
		acknowledged,
		asked,
		send: (token: unknown) => Effect.asVoid(Queue.offer(tokens, token)),
		watch: (reply: (token: ApnsToken) => Effect.Effect<void, AuthError | RpcClientError.RpcClientError>) =>
			Stream.runForEach(
				observePushTokens(
					Stream.map(Stream.fromQueue(tokens), value => ({value})),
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
	'ignores invalid and repeated tokens, and tries a dropped one again until it is taken or replaced',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		yield* Effect.forkChild(phone.watch(token => (token === A ? Effect.fail(dropped) : Effect.void)))
		yield* phone.send(undefined)
		yield* phone.send('wrong')
		yield* phone.send(String.toUpperCase(A))
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* TestClock.adjust('1 minute')
		assert.isTrue(Array.every(yield* Queue.takeAll(phone.asked), token => token === A))
		yield* TestClock.adjust('1 hour')
		assert.isTrue(Array.every(yield* Queue.takeAll(phone.asked), token => token === A))
		assert.isEmpty(yield* Queue.clear(phone.acknowledged))
		yield* phone.send(B)
		assert.strictEqual(yield* Queue.take(phone.acknowledged), B)
	})
)

it.effect(
	'rotation replaces a slow request and ignores its old acknowledgement',
	Effect.fnUntraced(function* () {
		const phone = yield* standIn()
		const oldAnswer = yield* Deferred.make<void>()
		yield* Effect.forkChild(
			phone.watch(token => oldAnswer.pipe(Deferred.await, Effect.when(Effect.succeed(token === A)), Effect.asVoid))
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
			Stream.fromQueue(sessions).pipe(
				Stream.switchMap(
					Option.match({
						onNone: () => Stream.empty,
						onSome: generation =>
							Stream.fromEffectDrain(phone.watch(() => (generation === 1 ? Effect.fail(refused) : Effect.void)))
					})
				),
				Stream.runDrain
			)
		)
		yield* Queue.offer(sessions, Option.some(1))
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.asked), A)
		yield* TestClock.adjust('1 second')
		yield* phone.send(B)
		yield* TestClock.adjust('1 minute')
		assert.isEmpty(yield* Queue.clear(phone.asked))
		yield* Queue.offer(sessions, Option.none())
		yield* Queue.offer(sessions, Option.some(2))
		yield* phone.send(A)
		assert.strictEqual(yield* Queue.take(phone.acknowledged), A)
		assert.deepStrictEqual(yield* Queue.clear(phone.asked), [A])
	})
)
