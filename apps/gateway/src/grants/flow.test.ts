import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, Option} from 'effect'

import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {Destination, destination, flowLifetime, makeFlow} from './flow.ts'

import {ServerId} from '#connections/contract.ts'

it.layer(NodeCrypto.layer)(test =>
	test.effect(
		'a fresh Gateway recovers only the signed return for the matching owner and flow',
		Effect.fnUntraced(function* () {
			const id = ServerId.make('provider')
			const userId = UserId.make('github:1')
			const issued = yield* (yield* makeFlow).seal(Destination.make({id, native: false, period: '7d'}), userId)
			const restarted = yield* makeFlow
			const recovered = yield* Effect.fromOption(
				yield* restarted.verify(issued.state, issued.cookie, userId, Option.none())
			)
			assert.strictEqual(destination(recovered, 'failed'), '/?connection=provider&outcome=failed&period=7d')
			assert.isTrue(
				Option.isNone(yield* restarted.verify(issued.state, issued.cookie, UserId.make('github:2'), Option.none()))
			)
			assert.isTrue(
				Option.isNone(yield* restarted.verify(issued.state, issued.cookie, userId, Option.some(ServerId.make('other'))))
			)
			assert.isTrue(
				Option.isNone(
					yield* restarted.verify(
						issued.state,
						(yield* restarted.seal(Destination.make({id, native: false, period: '1h'}), userId)).cookie,
						userId,
						Option.none()
					)
				)
			)
			yield* TestClock.adjust(flowLifetime)
			assert.isTrue(Option.isNone(yield* restarted.verify(issued.state, issued.cookie, userId, Option.none())))
		})
	)
)
