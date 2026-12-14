import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Deferred, Duration, Effect, Fiber, FileSystem, Function, Layer, Option, Stream} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Auth, requireAdmin} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {User, UserId} from '@deslop/runtime/shared/auth'

import {Usage} from './server.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {AiKeyId, AiKeyIdentity} from '#ai-proxy/contract.ts'
import {Discovery} from '#connections/contract.ts'
import type {WatchedConnection} from '#connections/contract.ts'
import {connectionFailure} from '#connections/failure.ts'
import {Connections} from '#connections/server.ts'
import {layerUpstream} from '#network/server.ts'
import {Upstreams} from '#upstreams/server.ts'

// More old calls than one delete statement removes, so the sweep has to go round again.
const SWEEP_BATCH = 5000
const ADMIN = User.make({admin: true, id: UserId.make('github:1'), name: 'admin'})

// The test clock starts at zero and stands for the present: a far jump forward wakes every sleeping fiber at each of its steps, which takes minutes.
function daysAgo(days: number) {
	return -Duration.toMillis(Duration.days(days))
}

// Both servers sit under the gateway's own domain, so adding them asks only Auth and Upstreams, never the network.
const layer = Layer.mergeAll(Usage.layer, AiMetering.layer, Connections.layer).pipe(
	Layer.provideMerge(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		)
	),
	Layer.provide(Layer.mock(Auth, {user: () => Effect.succeed(ADMIN)})),
	Layer.provide(
		Layer.mock(Upstreams, {
			use: (_authorize, run) =>
				Effect.mapError(
					run({
						callTool: () => Effect.die('no tool is called'),
						expired: Function.constFalse,
						instructions: Option.none(),
						listTools: () => Effect.succeed([]),
						readResource: () => Effect.die('no page is read'),
						serverInfo: Option.none()
					}),
					connectionFailure('Discovery failed')
				)
		})
	),
	Layer.provide(layerUpstream),
	Layer.provide(NodeCrypto.layer),
	Layer.provide(NodeServices.layer),
	Layer.provide(
		Layer.succeed(
			Origins,
			Origins.of({
				app: new URL('https://gateway.example.test'),
				domain: Option.some({
					auth: new URL('https://auth.example.test'),
					gateway: new URL('https://gateway.example.test'),
					traces: new URL('https://scope.example.test')
				})
			})
		)
	)
)

it.layer(layer)(test =>
	test.effect(
		'the sweep deletes every call older than thirty days, whoever made it, and keeps the rest',
		Effect.fnUntraced(function* () {
			const connections = yield* Connections
			const metering = yield* AiMetering
			const added = yield* connections.add(
				'https://dormant.example.test/mcp',
				yield* requireAdmin(ADMIN, 'Admin required'),
				Headers.empty
			)
			const generation = (yield* connections.get(added.id)).generation
			// Neither owner nor server calls again after its last row: a counted call no longer deletes anything itself.
			for (const age of [90, 31, 30, 29, 0]) {
				yield* TestClock.setTime(daysAgo(age))
				yield* connections.called(added.id, generation)
				yield* (yield* metering.observe(
					AiKeyIdentity.make({keyId: AiKeyId.make('test-key'), owner: UserId.make('github:2'), provider: 'anthropic'}),
					{app: Option.none(), at: yield* DateTime.now, model: Option.none()},
					{accepted: true, sse: false}
				)).save
			}
			// More old calls than one batch, so the sweep goes on until none is left.
			yield* TestClock.setTime(daysAgo(60))
			yield* Effect.forEach(Array.range(1, SWEEP_BATCH), () => connections.called(added.id, generation), {
				concurrency: 1,
				discard: true
			})
			yield* TestClock.setTime(daysAgo(0))
			assert.deepStrictEqual(yield* (yield* Usage).sweep, {aiCalls: 2, mcpCalls: 2 + SWEEP_BATCH})
			assert.deepStrictEqual(yield* (yield* Usage).sweep, {aiCalls: 0, mcpCalls: 0})
		})
	)
)

function discoveredTools(rows: readonly WatchedConnection[]) {
	return Array.map(rows, row => [row.tools, row.names])
}

it.layer(layer)(test =>
	test.effect(
		'a tool rename publishes one consistent list even when the count stays the same',
		Effect.fnUntraced(function* () {
			const admin = yield* requireAdmin(ADMIN, 'Admin required')
			const connections = yield* Connections
			const server = yield* connections.add('https://renaming.example.test/mcp', admin, Headers.empty)
			function report(name: string) {
				return connections.report(
					server.id,
					server.generation,
					Discovery.cases.Discovered.make({icons: [], instructions: Option.none(), tools: [name]})
				)
			}
			yield* report('before')
			const started = yield* Deferred.make<void>()
			const watching = yield* connections.watch(admin).pipe(
				Stream.tap(() => Deferred.succeed(started, undefined)),

				Stream.take(2),
				Stream.runCollect,
				Effect.forkChild
			)
			yield* Deferred.await(started)
			yield* report('after')
			const [before, after] = yield* Fiber.join(watching)
			assert.isDefined(before)
			assert.isDefined(after)
			assert.deepStrictEqual(discoveredTools(before), [[1, ['before']]])
			assert.deepStrictEqual(discoveredTools(after), [[1, ['after']]])
		})
	)
)
