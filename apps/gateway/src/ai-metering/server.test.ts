import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Layer, Option} from 'effect'

import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {AiMetering} from './server.ts'
import {UNKNOWN} from './usage.ts'

import {AiProxy} from '#ai-proxy/server.ts'

const OWNER = UserId.make('github:1')

it.layer(
	Layer.provide(AiMetering.layer, AiProxy.migrations).pipe(
		Layer.provideMerge(layerMemoryStore),
		Layer.provide([NodeCrypto.layer, NodeServices.layer])
	)
)(test =>
	test.effect(
		'sums the owner’s calls by hour, uncertain where any is, and nobody else’s',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(Duration.toMillis(Duration.days(10)))
			const at = yield* DateTime.now
			const metering = yield* AiMetering
			const known = {...UNKNOWN, costUncertain: false, tokensUncertain: false}
			for (const call of [
				{...known, at, costUsd: 0.5, owner: OWNER, tokens: 10},
				{...known, at: DateTime.subtract(at, {hours: 30}), costUsd: 0.25, owner: OWNER},
				{...UNKNOWN, at, owner: OWNER},
				{...known, at, costUsd: 10, owner: UserId.make('github:other')}
			]) {
				yield* metering.record({app: Option.none(), provider: Option.none(), ...call})
			}
			const hours = yield* metering.hours(OWNER, 48)
			assert.deepStrictEqual(
				Array.map(hours, hour => [hour.ago, hour.calls, hour.costUsd, hour.costUncertain, hour.tokens]),
				[
					[0, 2, 0.5, true, 10],
					[30, 1, 0.25, false, 0]
				]
			)
		})
	)
)
