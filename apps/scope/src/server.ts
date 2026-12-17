import {Effect, Layer} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {ingestionHttp, ingestionToolHandlers, ingestionTools} from '#ingestion/handlers.ts'
import {Ingestion} from '#ingestion/server.ts'
import {metricToolHandlers, metricTools} from '#metrics/handlers.ts'
import {MetricReads} from '#metrics/server.ts'
import {searchToolHandlers, searchTools} from '#search/handlers.ts'
import {Search} from '#search/server.ts'
import {scopeNotifications} from '#telemetry/notifications.ts'
import {Telemetry} from '#telemetry/server.ts'
import {traceAppResource} from '#traces/mcp-app.ts'
import {traceAppHandlers, traceAppTools} from '#traces/mcp.ts'
import icon from '#web/icon.svg'

const toolkit = Toolkit.merge(searchTools, ingestionTools, metricTools, traceAppTools)

const layerServices = Layer.provideMerge(
	Layer.mergeAll(Search.layer, Ingestion.layer, MetricReads.layer),
	Telemetry.layer
)

const handlers = RpcContracts.toLayer(
	Effect.gen(function* () {
		const metrics = yield* MetricReads
		const search = yield* Search
		const telemetry = yield* Telemetry
		return RpcContracts.of({
			'activity.hour': input => telemetry.watchHour(input.first),
			'activity.incidents': () => telemetry.watchIncidents,
			'activity.watch': telemetry.watchActivity,
			'metrics.read': metrics.metric,
			'metrics.watch': metrics.metrics,
			'telemetry.diagnostic': telemetry.watchDiagnostic,
			'telemetry.searchLogs': search.sourceLogs,
			'telemetry.trace': telemetry.watchTrace,
			'telemetry.watch': telemetry.watch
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
					'For an overview use list_operations; if you have a trace id, show_trace directly. search_traces finds individual requests and search_logs finds uncorrelated causes. list_metrics and query_metric read the runtime’s counters, gauges and histograms, such as rpc.requests and rpc.duration.',
				registrations: McpServer.toolkit(toolkit).pipe(
					Layer.provide(
						Layer.mergeAll(searchToolHandlers, ingestionToolHandlers, metricToolHandlers, traceAppHandlers)
					),
					Layer.merge(traceAppResource)
				)
			})
		),
		layerServices
	),
	telemetry: false
})
