import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Layer, Option} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {Usage} from './server.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {AiKeyId, AiKeyIdentity} from '#ai-proxy/contract.ts'

// More old calls than one delete statement removes, so the sweep has to go round again.
const SWEEP_BATCH = 5000

// The test clock starts at zero and stands for the present: a far jump forward wakes every sleeping fiber at each of its steps, which takes minutes.
function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

const layer = Layer.mergeAll(Usage.layer, AiMetering.layer).pipe(
	Layer.provideMerge(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		)
	),
	Layer.provide(NodeCrypto.layer),
	Layer.provide(NodeServices.layer)
)

it.layer(layer)(test =>
	test.effect(
		'the sweep deletes every call older than thirty days, whoever made it, and keeps the rest',
		Effect.fnUntraced(function* () {
			const metering = yield* AiMetering
			const call = Effect.gen(function* () {
				yield* (yield* metering.observe(
					AiKeyIdentity.make({keyId: AiKeyId.make('test-key'), owner: UserId.make('github:2'), provider: 'anthropic'}),
					{app: Option.none(), at: yield* DateTime.now, model: Option.none()},
					{accepted: true, sse: false}
				)).save
			})
			// The owner does not call again after its last row: a counted call no longer deletes anything itself.
			for (const age of [90, 31, 30, 29, 0]) {
				yield* TestClock.setTime(daysAgo(age))
				yield* call
			}
			// More old calls than one batch, so the sweep goes on until none is left.
			yield* TestClock.setTime(daysAgo(60))
			yield* Effect.forEach(Array.range(1, SWEEP_BATCH), () => call, {concurrency: 1, discard: true})
			yield* TestClock.setTime(daysAgo(0))
			assert.strictEqual(yield* (yield* Usage).sweep, 2 + SWEEP_BATCH)
			assert.strictEqual(yield* (yield* Usage).sweep, 0)
		})
	)
)
