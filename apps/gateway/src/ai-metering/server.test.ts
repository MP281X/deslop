import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Layer, Option, Stream, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {monthBudgets, payerRows} from './screen.ts'
import {AiMetering} from './server.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

const OWNER = UserId.make('github:1')
const DAY = Duration.toMillis(Duration.days(1))

const layer = pipe(
	Layer.mergeAll(AiMetering.layer, AiProxy.migrations),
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
		'reports every recorded payer without a saved key, including historical and incomplete spend',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(14 * DAY + 90_000)
			const now = yield* DateTime.now
			const metering = yield* AiMetering
			const record = Effect.fnUntraced(function* (owner: UserId, at: DateTime.Utc, body: string, provider: AiProvider) {
				const metered = yield* metering.observe(
					{keyId: 'earlier-key', owner, provider},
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
			assert.deepStrictEqual(
				Array.map(payerRows(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '7d')))), row => [
					row.item.title,
					row.item.trailing
				]),
				[
					['OpenCode balance', '$0.75'],
					['BYOK', '~$1.25'],
					['OpenAI', '~$2.50'],
					['Free', '$0.25'],
					['Go', '$0.50'],
					['Go Plus', '$1.00']
				]
			)
			yield* metering.setBudget(OWNER, {amount: 50, month: '1970-01', spendSource: 'openai'})
			yield* metering.setBudget(OWNER, {amount: 15, month: '1970-02', spendSource: 'openai'})
			yield* metering.setBudget(UserId.make('github:other'), {amount: 2, month: '1970-01', spendSource: 'openai'})
			const latest = Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '10m')))
			assert.deepStrictEqual(
				pipe(
					monthBudgets(latest),
					Array.findFirst(row => row.payer === 'openai'),
					Option.map(row => row.item.trailing)
				),
				Option.some('~$47.50 left')
			)
			assert.deepStrictEqual(
				Array.map(payerRows(latest), row => row.item.line),
				['1 estimated call · 1 call with missing cost']
			)
			assert.deepStrictEqual(
				Array.map(latest.report.totals, total => total.costUsd),
				[2.5]
			)
			assert.deepStrictEqual(
				Array.map(payerRows(latest), row => pipe(row.readings, Array.last, Option.flatMap(Struct.get('value')))),
				[Option.some(2.5)]
			)
		})
	)
)
