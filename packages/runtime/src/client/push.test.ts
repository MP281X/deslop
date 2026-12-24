import {assert, it} from '@effect/vitest'

import {Array, Effect, Queue, Stream, String, pipe} from 'effect'

import {RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {registerTokens} from './push.ts'

import type {ApnsToken} from '#shared/apns.ts'

const A = String.repeat('a', 64)
const B = String.repeat('b', 64)
const dropped = RpcClientError.RpcClientError.make({
	reason: Socket.SocketReadError.make({cause: 'The connection dropped'})
})

it.effect(
	'ignores invalid and repeated tokens, and tries a dropped one again until it is taken or replaced',
	Effect.fnUntraced(function* () {
		const tokens = yield* Queue.unbounded<unknown>()
		const asked = yield* Queue.unbounded<ApnsToken>()
		const named = Stream.map(Stream.fromQueue(tokens), value => ({value}))
		yield* registerTokens(named, token =>
			pipe(asked, Queue.offer(token), Effect.andThen(token === A ? Effect.fail(dropped) : Effect.void))
		).pipe(Stream.runDrain, Effect.forkChild)
		yield* Queue.offerAll(tokens, [undefined, 'wrong', String.toUpperCase(A), A])
		assert.strictEqual(yield* Queue.take(asked), A)
		yield* TestClock.adjust('1 hour')
		assert.isTrue(Array.every(yield* Queue.takeAll(asked), token => token === A))
		yield* Queue.offer(tokens, B)
		assert.strictEqual(yield* Queue.take(asked), B)
		yield* TestClock.adjust('1 hour')
		assert.deepStrictEqual(yield* Queue.clear(asked), [])
	})
)
