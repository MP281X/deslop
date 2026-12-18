import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Layer, Option, Order, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import type {AiUsageBucket} from './contract.ts'
import {AiMetering, EVERYONE} from './server.ts'

import {AiKeyId, AiKeyIdentity} from '#ai-proxy/contract.ts'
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

function receiptRows(window: {readonly report: {readonly series: readonly AiUsageBucket[]}}) {
	return Array.map(window.report.series, row => [
		row.spendSource,
		row.unknownCostCalls,
		row.unknownTokenRows,
		row.costUsd
	])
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
	Layer.provide(NodeCrypto.layer),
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
					AiKeyIdentity.make({keyId: AiKeyId.make('earlier-key'), owner, provider}),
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
			// An admin's report holds everyone's calls, each bucket naming its owner; a person's holds only their own.
			const everyone = Option.getOrThrow(yield* Stream.runHead(metering.usage(EVERYONE, '10m')))
			assert.deepStrictEqual(
				pipe(
					everyone.report.series,
					Array.sortBy(Order.mapInput(Order.flip(Order.Number), row => row.costUsd)),
					Array.map(row => [row.owner, row.costUsd])
				),
				[
					['github:other', 10],
					[OWNER, 2.5],
					[OWNER, 0]
				]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'one receipt per confirmed payer, from headers through partial or complete usage',
		Effect.fnUntraced(function* () {
			const metering = yield* AiMetering
			const at = yield* DateTime.now
			function observe(provider: AiProvider) {
				return metering.observe(
					AiKeyIdentity.make({keyId: AiKeyId.make('key'), owner: OWNER, provider}),
					{app: Option.none(), at, model: Option.none()},
					{accepted: true, sse: true}
				)
			}
			const read = metering.usage(OWNER, '10m').pipe(Stream.runHead, Effect.flatMap(Effect.fromOption))
			yield* observe('openai')
			const partial = yield* observe('anthropic')
			const routed = yield* observe('opencode')
			const encoder = new TextEncoder()
			yield* routed.write(encoder.encode('data: {"usage":{"input_tokens":10}}\n\n'))
			assert.deepStrictEqual(receiptRows(yield* read), [
				['byok', 1, 1, 0],
				['openai', 1, 1, 0]
			])
			yield* routed.write(encoder.encode('data: {"usage":{"opencode":{"billing_source":"go"}}}\n\n'))
			assert.deepStrictEqual(receiptRows(yield* read), [
				['byok', 1, 1, 0],
				['go', 1, 1, 0],
				['openai', 1, 1, 0]
			])
			yield* routed.write(encoder.encode('data: {"usage":{"output_tokens":2,"cost":0.5}}\n\n'))
			yield* routed.save
			yield* routed.save
			yield* partial.write(
				encoder.encode(
					'data: {"type":"message_start","message":{"model":"claude-haiku-5-5","usage":{"input_tokens":10}}}\n\n'
				)
			)
			yield* partial.save
			assert.deepStrictEqual(receiptRows(yield* read), [
				['byok', 1, 1, 0.000001],
				['go', 0, 0, 0.5],
				['openai', 1, 1, 0]
			])
		})
	)
)
