import {assert, it} from '@effect/vitest'

import {ConfigProvider, Context, Effect, Function, Layer, Option, Ref, pipe} from 'effect'

import {McpSchema, McpServer} from 'effect/ai'
import {Digest} from 'effect/crypto'
import {Headers} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'

import {Gateway} from './server.ts'

import {ConnectionGeneration, ServerId} from '#connections/contract.ts'
import type {ConnectionState} from '#connections/contract.ts'
import {Connections} from '#connections/server.ts'
import {Grants} from '#grants/server.ts'
import {Upstreams} from '#upstreams/server.ts'

const server = {
	error: Option.none(),
	generation: ConnectionGeneration.make('one'),
	icons: [],
	id: ServerId.make('public'),
	instructions: Option.none(),
	issuer: Option.none(),
	mode: 'public',
	name: 'Public tools',
	scope: Option.none(),
	status: 'Connected',
	tools: 1,
	url: 'https://public.example.test/mcp'
} satisfies ConnectionState

class RefreshState extends Context.Service<
	RefreshState,
	{readonly notifications: Ref.Ref<number>; readonly tool: Ref.Ref<{maximum: number; schema: string}>}
>()('@deslop/gateway/gateway/server.test/RefreshState') {}

const layer = Layer.unwrap(
	Effect.gen(function* () {
		const tool = yield* Ref.make({maximum: 10, schema: 'https://json-schema.org/draft/2020-12/schema'})
		const notifications = yield* Ref.make(0)
		const notify = Ref.update(notifications, count => count + 1)
		const registry = Layer.effect(
			McpServer.McpServer,
			Effect.map(McpServer.McpServer.make, service => ({
				...service,
				// McpServer announces each registration itself.
				addTool: () => notify,
				notifications: {...service.notifications, 'notifications/tools/list_changed': () => notify}
			}))
		)
		const upstreams = Layer.mock(Upstreams, {
			use: (_authorize, run) =>
				run({
					callTool: () => Effect.die('no tool is called'),
					expired: Function.constFalse,
					instructions: Option.none(),
					listTools: () =>
						Effect.map(Ref.get(tool), current => [
							McpSchema.Tool.make({
								inputSchema: {
									$schema: current.schema,
									properties: {limit: {maximum: current.maximum, type: 'number'}},
									type: 'object'
								},
								name: 'list'
							})
						]),
					serverInfo: Option.none()
				})
		})
		return pipe(
			Gateway.layer,
			Layer.provide(
				Layer.mergeAll(
					registry,
					upstreams,
					Layer.mock(Auth, {}),
					Layer.mock(Connections, {
						definitions: Effect.succeed([server]),
						get: () => Effect.succeed(server),
						report: () => Effect.void
					}),
					Layer.mock(Digest.Digest, {}),
					Layer.mock(Grants, {}),
					ConfigProvider.layer(ConfigProvider.fromUnknown({APP_URL: 'https://gateway.example.test'}))
				)
			),
			Layer.merge(Layer.succeed(RefreshState, {notifications, tool}))
		)
	})
)

it.layer(layer)(test =>
	test.effect(
		'notifies once for a changed published schema and not for identical published tools',
		Effect.fnUntraced(function* () {
			const state = yield* RefreshState
			const gateway = yield* Gateway
			const refresh = gateway.connected(Headers.empty)
			yield* refresh
			yield* Ref.set(state.notifications, 0)

			yield* Ref.update(state.tool, current => ({...current, maximum: 20}))
			yield* refresh
			assert.strictEqual(yield* Ref.get(state.notifications), 1)

			yield* refresh
			assert.strictEqual(yield* Ref.get(state.notifications), 1)

			yield* Ref.update(state.tool, current => ({...current, schema: 'http://json-schema.org/draft-07/schema#'}))
			yield* refresh
			assert.strictEqual(yield* Ref.get(state.notifications), 1)
		})
	)
)
