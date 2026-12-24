import {Effect, Function, Layer} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import icon from './icon.svg'

import {healthViews} from '#health/mcp-app.ts'
import {healthToolHandlers, healthTools} from '#health/mcp.ts'
import {Health} from '#health/server.ts'
import {ingestionHttp, ingestionToolHandlers, ingestionTools} from '#ingestion/handlers.ts'
import {Ingestion} from '#ingestion/server.ts'
import {metricToolHandlers, metricTools} from '#metrics/handlers.ts'
import {MetricReads} from '#metrics/server.ts'
import {searchToolHandlers, searchTools} from '#search/handlers.ts'
import {Search} from '#search/server.ts'
import {scopeNotifications} from '#telemetry/notifications.ts'
import {Telemetry} from '#telemetry/server.ts'
import {scopeViews} from '#traces/mcp-app.ts'
import {traceAppHandlers, traceAppTools} from '#traces/mcp.ts'

const toolkit = Toolkit.merge(healthTools, searchTools, ingestionTools, metricTools, traceAppTools)

const layerServices = Layer.provideMerge(
	Layer.mergeAll(Health.layer, Search.layer, Ingestion.layer, MetricReads.layer),
	Telemetry.layer
)

const handlers = RpcContracts.toLayer(
	Effect.gen(function* () {
		const health = yield* Health
		const telemetry = yield* Telemetry
		return RpcContracts.of({
			'activity.watch': telemetry.watchActivity,
			// Its tiles only show what broke.
			'wall.act': Function.constant(Effect.void),
			'wall.watch': () => health.watch
		})
	})
)

// The receiver never exports its own spans or query traffic back into itself.
runApp({
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			scopeNotifications,
			ingestionHttp,
			layerRpc({group: RpcContracts, handlers}),
			layerMcp({
				instructions:
					'check_apps says which apps are fine, odd or broken, as Scope’s own screen does. For every route use list_operations; if you have a trace id, show_trace directly. search_traces finds individual requests and search_logs finds uncorrelated causes. list_metrics and query_metric read the runtime’s counters, gauges and histograms, such as rpc.requests and rpc.duration.',
				registrations: McpServer.toolkit(toolkit).pipe(
					Layer.provide(
						Layer.mergeAll(
							healthToolHandlers,
							searchToolHandlers,
							ingestionToolHandlers,
							metricToolHandlers,
							traceAppHandlers
						)
					),
					Layer.merge(Layer.merge(healthViews, scopeViews))
				)
			})
		),
		layerServices
	),
	telemetry: false
})
