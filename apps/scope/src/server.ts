import {Layer} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {activityHandlers} from '#activity/handlers.ts'
import {ingestionHttp, ingestionToolHandlers, ingestionTools} from '#ingestion/handlers.ts'
import {Ingestion} from '#ingestion/server.ts'
import {metricToolHandlers, metricTools} from '#metrics/handlers.ts'
import {metricRpcHandlers} from '#metrics/rpc.ts'
import {MetricReads} from '#metrics/server.ts'
import {searchToolHandlers, searchTools} from '#search/handlers.ts'
import {Search} from '#search/server.ts'
import {telemetryHandlers} from '#telemetry/handlers.ts'
import {Telemetry} from '#telemetry/server.ts'
import icon from '#web/icon.svg'

const toolkit = Toolkit.merge(searchTools, ingestionTools, metricTools)

const layerServices = Layer.provideMerge(
	Layer.mergeAll(Search.layer, Ingestion.layer, MetricReads.layer),
	Telemetry.layer
)

// The receiver never exports its own spans or query traffic back into itself.
runApp({
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			ingestionHttp,
			layerRpc({group: RpcContracts, handlers: Layer.mergeAll(telemetryHandlers, activityHandlers, metricRpcHandlers)}),
			layerMcp({
				instructions:
					'For an overview use list_operations; if you have a trace id, read_trace directly. search_traces finds individual requests and search_logs finds uncorrelated causes. list_metrics and query_metric read the runtime’s counters, gauges and histograms, such as rpc.requests and rpc.duration.',
				registrations: Layer.provide(
					McpServer.toolkit(toolkit),
					Layer.mergeAll(searchToolHandlers, ingestionToolHandlers, metricToolHandlers)
				)
			})
		),
		layerServices
	),
	telemetry: false
})
