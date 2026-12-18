import {Array, Layer} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {noRuns, runsTable} from '#list/web.ts'

export const ROUTES: AppUri = 'ui://scope/routes'
export const LOGS: AppUri = 'ui://scope/logs'
export const METRIC: AppUri = 'ui://scope/metric'
export const TRACES: AppUri = 'ui://scope/traces'
export const WATERFALL: AppUri = 'ui://scope/trace-waterfall'

// The traces search_traces found, as a route's runs draw them, or the runs' own line when there are none in its range.
export function tracesView(h: WebHost, runs: Parameters<typeof runsTable>[1], range: string) {
	return Array.isReadonlyArrayEmpty(runs) ? noRuns(h, range) : runsTable(h, runs)
}

// Every list a tool returns has a view drawn with the page's own rows.
export const scopeViews = Layer.mergeAll(
	layerMcpView({name: 'Scope routes', tool: 'list_operations', uri: ROUTES}),
	layerMcpView({name: 'Scope logs', tool: 'search_logs', uri: LOGS}),
	layerMcpView({name: 'Scope metric', tool: 'query_metric', uri: METRIC}),
	layerMcpView({name: 'Scope traces', tool: 'search_traces', uri: TRACES}),
	layerMcpView({name: 'Trace waterfall', tool: 'show_trace', uri: WATERFALL})
)
