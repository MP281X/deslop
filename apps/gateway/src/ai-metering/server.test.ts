import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Function, Layer, Option, Order, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import type {AiUsageRoute} from './contract.ts'
import {AiMetering, EVERYONE} from './server.ts'

import {AiKeyId, AiKeyIdentity} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

const OWNER = UserId.make('github:1')
const DAY = Duration.toMillis(Duration.days(1))

type Window = {readonly routes: readonly AiUsageRoute[]}

// Each route's model, cost and whether `~` marks it, the costliest first.
function spend(window: Window) {
	return pipe(
		window.routes,
		Array.sortBy(Order.mapInput(Order.flip(Order.Number), route => route.costUsd)),
		Array.map(route => [Option.getOrElse(route.model, Function.constant('')), route.costUsd, route.costUncertain])
	)
}

function receipts(window: Window) {
	return Array.map(window.routes, route => [
		Option.getOrUndefined(route.provider),
		route.costUncertain,
		route.tokensUncertain,
		route.costUsd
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
					`{"model":"${payer[0]}","usage":{"cost":${payer[1]},"opencode":{"billing_source":"${payer[0]}"}}}`,
					'opencode'
				)
			}
			yield* record(
				OWNER,
				now,
				'{"model":"estimated","usage":{"cost":2.5,"opencode":{"billing_source":"openai","estimated":true}}}',
				'opencode'
			)
			yield* record(OWNER, now, '{}', 'openai')
			yield* record(
				UserId.make('github:other'),
				now,
				'{"model":"other","usage":{"cost":10,"opencode":{"billing_source":"go"}}}',
				'opencode'
			)
			assert.deepStrictEqual(spend(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '7d')))), [
				['estimated', 2.5, true],
				['byok', 1.25, true],
				['go-plus', 1, false],
				['balance', 0.75, false],
				['go', 0.5, false],
				['free', 0.25, false],
				['', 0, true]
			])
			assert.deepStrictEqual(spend(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '24h')))), [
				['estimated', 2.5, true],
				['', 0, true]
			])
			// An admin's report holds everyone's calls; a person's holds only their own.
			const everyone = Option.getOrThrow(yield* Stream.runHead(metering.usage(EVERYONE, '24h')))
			assert.deepStrictEqual(spend(everyone), [
				['other', 10, false],
				['estimated', 2.5, true],
				['', 0, true]
			])
			// What each person came to is an admin's to read, so a person's own report names nobody.
			assert.deepStrictEqual(
				Array.map(everyone.people, found => [found.person, found.costUsd, found.costUncertain]),
				[
					[OWNER, 2.5, true],
					['github:other', 10, false]
				]
			)
			assert.deepStrictEqual(Option.getOrThrow(yield* Stream.runHead(metering.usage(OWNER, '24h'))).people, [])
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
			const read = metering.usage(OWNER, '24h').pipe(Stream.runHead, Effect.flatMap(Effect.fromOption))
			yield* observe('openai')
			const partial = yield* observe('anthropic')
			const routed = yield* observe('opencode')
			const encoder = new TextEncoder()
			yield* routed.write(encoder.encode('data: {"usage":{"input_tokens":10}}\n\n'))
			assert.deepStrictEqual(receipts(yield* read), [
				['anthropic', true, true, 0],
				['openai', true, true, 0]
			])
			yield* routed.write(encoder.encode('data: {"usage":{"opencode":{"billing_source":"go"}}}\n\n'))
			assert.deepStrictEqual(receipts(yield* read), [
				['anthropic', true, true, 0],
				['openai', true, true, 0],
				['opencode', true, true, 0]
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
			assert.deepStrictEqual(receipts(yield* read), [
				['openai', true, true, 0],
				['opencode', false, false, 0.5],
				['anthropic', true, true, 0.000001]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'an open report re-reads only the slots calls changed, and still matches a report read whole',
		Effect.fnUntraced(function* () {
			const metering = yield* AiMetering
			const start = 40 * DAY + Duration.toMillis(Duration.hours(5))
			yield* TestClock.setTime(start)
			const call = Effect.fnUntraced(function* (hoursAgo: number, cost: number) {
				const metered = yield* metering.observe(
					AiKeyIdentity.make({keyId: AiKeyId.make('key'), owner: OWNER, provider: 'opencode'}),
					{
						app: Option.some('stash'),
						at: DateTime.subtract(yield* DateTime.now, {hours: hoursAgo}),
						model: Option.none()
					},
					{accepted: true, sse: false}
				)
				yield* metered.write(
					new TextEncoder().encode(`{"usage":{"cost":${cost},"opencode":{"billing_source":"balance"}}}`)
				)
				return metered
			})
			function read(owner: typeof EVERYONE | UserId) {
				return metering.usage(owner, '24h').pipe(Stream.runHead, Effect.flatMap(Effect.fromOption))
			}
			yield* (yield* call(23, 1)).save
			yield* (yield* call(3, 2)).save
			yield* read(EVERYONE)
			// A call that began hours ago ends only now, and one is made after the next slots begin while nobody watches.
			const late = yield* call(12, 4)
			yield* read(EVERYONE)
			yield* late.save
			yield* (yield* call(0, 8)).save
			assert.deepStrictEqual(spend(yield* read(EVERYONE)), [['', 15, false]])
			for (const minutes of [65, 130]) {
				yield* TestClock.setTime(start + Duration.toMillis(Duration.minutes(minutes)))
				yield* (yield* call(0, 16)).save
				yield* read(EVERYONE)
			}
			// The first call has left the day; the owner's own report is read whole here for the first time.
			assert.deepStrictEqual(spend(yield* read(EVERYONE)), [['', 46, false]])
			assert.deepStrictEqual((yield* read(EVERYONE)).routes, (yield* read(OWNER)).routes)
			// A clock set back shows the slots it returns to, which the report had let go.
			yield* TestClock.setTime(start)
			assert.deepStrictEqual(spend(yield* read(EVERYONE)), [['', 15, false]])
		})
	)
)
