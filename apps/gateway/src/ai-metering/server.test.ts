import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Layer, Number, Option, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {AiMetering} from './server.ts'
import {UNKNOWN} from './usage.ts'

import {AiKeyId} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

const OWNER = UserId.make('github:1')

it.layer(
	Layer.provide(AiMetering.layer, AiProxy.migrations).pipe(
		Layer.provideMerge(layerMemoryStore),
		Layer.provide([NodeCrypto.layer, NodeServices.layer])
	)
)(test => {
	test.effect(
		'sums the owner’s calls by key and hour, uncertain where any is, and nobody else’s',
		Effect.fnUntraced(function* () {
			yield* TestClock.adjust('2 days')
			const at = yield* DateTime.now
			const metering = yield* AiMetering
			const keyId = Option.some(AiKeyId.make('original'))
			const replacement = Option.some(AiKeyId.make('replacement'))
			const known = {...UNKNOWN, costUncertain: false, keyId, tokensUncertain: false}
			const unknownTokens = {...known, costUsd: 0.5, tokens: 0, tokensUncertain: true}
			for (const call of [
				{...known, at, costUsd: 0.5, owner: OWNER, tokens: 10},
				{...known, at: DateTime.subtract(at, {hours: 30}), costUsd: 0.25, owner: OWNER},
				{...UNKNOWN, at, keyId, owner: OWNER},
				{...known, at, costUsd: 1, keyId: replacement, owner: OWNER},
				{...unknownTokens, at, keyId: replacement, owner: OWNER},
				{...known, at, costUsd: 10, owner: UserId.make('github:other')}
			]) {
				yield* metering.record({app: Option.none(), provider: Option.some('anthropic'), ...call})
			}
			const hours = yield* metering.hours(OWNER, {hours: 48})
			assert.deepStrictEqual(
				Array.map(hours, hour => [
					hour.ago,
					hour.calls,
					hour.costUsd,
					hour.costUncertain,
					hour.tokens,
					hour.tokensUncertain,
					hour.keyId
				]),
				[
					[0, 2, 0.5, true, 10, true, keyId],
					[0, 2, 1.5, false, 0, true, replacement],
					[30, 1, 0.25, false, 0, false, keyId]
				]
			)
		})
	)

	test.effect(
		'includes both ends of a rolling window, keeping the oldest call in the graph',
		Effect.fnUntraced(function* () {
			yield* TestClock.adjust('37 minutes')
			const now = yield* DateTime.now
			const metering = yield* AiMetering
			for (const hours of [24, 168, 720]) {
				const owner = UserId.make(`github:${hours}`)
				const start = DateTime.subtract(now, {hours})
				for (const at of [
					DateTime.subtract(start, {minutes: 1}),
					start,
					DateTime.add(start, {minutes: 1}),
					now,
					DateTime.add(now, {minutes: 1})
				]) {
					yield* metering.record({
						...UNKNOWN,
						app: Option.none(),
						at,
						costUsd: 1,
						keyId: Option.none(),
						owner,
						provider: Option.none(),
						tokens: 1000
					})
				}
				const elapsed = yield* metering.hours(owner, {elapsed: {end: now, start}, hours})
				assert.deepStrictEqual(
					Array.map(elapsed, row => [row.ago, row.costUsd, row.tokens]),
					[
						[0, 1, 1000],
						[Number.decrement(hours), 2, 2000]
					]
				)
				const clipped = yield* metering.hours(owner, {
					elapsed: {end: DateTime.subtractDuration(now, '1 millis'), start: DateTime.add(start, {minutes: 1})},
					hours
				})
				assert.deepStrictEqual(Array.map(clipped, Struct.get('calls')), [1])
				const clock = yield* metering.hours(owner, {hours})
				assert.deepStrictEqual(
					Array.map(clock, row => [row.ago, row.calls]),
					[[0, 2]]
				)
			}
		})
	)
})
