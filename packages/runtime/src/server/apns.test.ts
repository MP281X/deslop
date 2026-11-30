import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Ref, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {Apns} from './apns.ts'

it.effect(
	'uses one twenty-second deadline for headers and a stalled APNs error body',
	Effect.fnUntraced(function* () {
		const cancelled = yield* Ref.make(false)
		const exchange = yield* Effect.forkChild(
			Apns.readReply(
				Effect.as(Effect.sleep('19 seconds'), {
					channel: Option.none(),
					reason: Effect.onInterrupt(Effect.never, () => Ref.set(cancelled, true)),
					status: 503
				})
			)
		)
		yield* TestClock.adjust('19 seconds')
		assert.isUndefined(exchange.pollUnsafe())
		yield* TestClock.adjust('1 second')
		assert.isDefined(exchange.pollUnsafe())
		assert.deepStrictEqual(yield* Fiber.join(exchange), {channel: Option.none(), reason: Option.none(), status: 503})
		assert.isTrue(yield* Ref.get(cancelled))
	})
)

it.effect(
	'keeps the success status and new channel ID without waiting for a body',
	Effect.fnUntraced(function* () {
		const exchange = yield* pipe(
			Effect.succeed({channel: Option.some('channel'), reason: Effect.never, status: 201}),
			Apns.readReply,
			Effect.forkChild
		)
		yield* TestClock.adjust(0)
		assert.isDefined(exchange.pollUnsafe())
		assert.deepStrictEqual(yield* Fiber.join(exchange), {
			channel: Option.some('channel'),
			reason: Option.none(),
			status: 201
		})
	})
)
