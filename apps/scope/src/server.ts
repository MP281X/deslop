import {Effect, Function, Layer} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {healthToolHandlers, healthTools} from '#health/mcp.ts'
import {Health} from '#health/server.ts'
import {ingestionHttp} from '#ingestion/handlers.ts'
import {ingestionToolHandlers, ingestionTools} from '#ingestion/mcp.ts'
import {Ingestion} from '#ingestion/server.ts'
import {searchToolHandlers, searchTools} from '#search/mcp.ts'
import {Search} from '#search/server.ts'
import {scopeNotifications} from '#telemetry/notifications.ts'
import {Telemetry} from '#telemetry/server.ts'
import {traceAppHandlers, traceAppTools} from '#traces/mcp.ts'

const toolkit = Toolkit.merge(healthTools, searchTools, ingestionTools, traceAppTools)

const layerServices = Layer.provideMerge(Layer.mergeAll(Health.layer, Search.layer, Ingestion.layer), Telemetry.layer)

const handlers = WallRpcs.toLayer(
	Effect.gen(function* () {
		const health = yield* Health
		return WallRpcs.of({
			// Its tiles only show what broke.
			'wall.act': Function.constant(Effect.void),
			'wall.watch': () => health.watch
		})
	})
)

runApp({
	icon,
	receiver: true,
	routes: Layer.provide(
		Layer.mergeAll(
			scopeNotifications,
			ingestionHttp,
			layerRpc({group: WallRpcs, handlers}),
			layerMcp({
				instructions:
					'check_apps says which apps are fine, odd or broken, as Scope’s own screen does. For every route use list_operations; if you have a trace id, show_trace directly. measure_latency counts one step and how it ended, such as the sign-in checks of Identity.caller and Identity.resolve. search_traces finds individual requests and search_logs finds uncorrelated causes.',
				registrations: Layer.provide(
					McpServer.toolkit(toolkit),
					Layer.mergeAll(healthToolHandlers, searchToolHandlers, ingestionToolHandlers, traceAppHandlers)
				)
			})
		),
		layerServices
	)
})
