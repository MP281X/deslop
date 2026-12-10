import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Layer, Option, Order, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import type {AiUsageBucket} from './contract.ts'
import {AiMetering} from './server.ts'

import {AiKeyId} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

const OWNER = UserId.make('github:1')
const DAY = Duration.toMillis(Duration.days(1))

function spend(window: {readonly report: {readonly series: readonly AiUsageBucket[]}}) {
	return pipe(
		window.report.series,
		Array.sortBy(Order.mapInput(Order.flip(Order.Number), row => row.costUsd)),
		Array.map(row => [row.spendSource, row.costUsd, row.estimatedCalls])
	)
}

const layer = Layer.mergeAll(AiMetering.layer, AiProxy.migrations).pipe(
	Layer.provideMerge(
		Layer.unwrap(
			Effect.map(
				FileSystem.FileSystem.use(fs => fs.makeTempDirectoryScoped()),
				layerDataStore
			)
		)
	),
	Layer.provide(NodeServices.layer)
)

it.layer(layer)(test =>
	test.effect(
		'reports every recorded payer without a saved key, including historical and incomplete spend, with no budgets',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(14 * DAY + 90_000)
			const now = yield* DateTime.now
			const metering = yield* AiMetering
			const record = Effect.fnUntraced(function* (owner: UserId, at: DateTime.Utc, body: string, provider: AiProvider) {
				const metered = yield* metering.observe(
					{keyId: AiKeyId.make('earlier-key'), owner, provider},
					{app: Option.none(), at, model: Option.none()},
					{accepted: true, sse: false}
				)
				yield* metered.write(new TextEncoder().encode(body))
				yield* metered.save
			})
			for (const payer of [
				['byok', 1.25],
				['balance', 0.75],
				['free', 0.25],
				['go', 0.5],
				['go-plus', 1]
			] as const) {
				yield* record(
					OWNER,
					DateTime.makeUnsafe(12 * DAY),
					`{"usage":{"cost":${payer[1]},"opencode":{"billing_source":"${payer[0]}"}}}`,
					'opencode'
				)
			}
			yield* record(
				OWNER,
				now,
				'{"usage":{"cost":2.5,"opencode":{"billing_source":"openai","estimated":true}}}',
				'opencode'
			)
			yield* record(OWNER, now, '{}', 'openai')
			yield* record(
				UserId.make('github:other'),
				now,
				'{"usage":{"cost":10,"opencode":{"billing_source":"openai"}}}',
				'opencode'
			)
			assert.deepStrictEqual(spend(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '7d')))), [
				['openai', 2.5, 1],
				['byok', 1.25, 0],
				['go-plus', 1, 0],
				['balance', 0.75, 0],
				['go', 0.5, 0],
				['free', 0.25, 0],
				['openai', 0, 0]
			])
			assert.deepStrictEqual(spend(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '10m')))), [
				['openai', 2.5, 1],
				['openai', 0, 0]
			])
		})
	)
)
