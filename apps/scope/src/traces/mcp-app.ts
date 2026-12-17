import {Array, Layer} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {noRuns, runsTable} from '#list/web.ts'

export const TRACES: AppUri = 'ui://scope/traces'
export const WATERFALL: AppUri = 'ui://scope/trace-waterfall'
export const SPAN_VIEW: AppUri = 'ui://scope/trace-span'

// The traces search_traces found, as an operation's runs draw them, or the runs' own line when there are none in its range.
export function tracesView(h: WebHost, runs: Parameters<typeof runsTable>[1], range: string) {
	return Array.isReadonlyArrayEmpty(runs) ? noRuns(h, range) : runsTable(h, runs)
}

export const traceAppResource = Layer.mergeAll(
	layerMcpView({name: 'Scope traces', tool: 'search_traces', uri: TRACES}),
	layerMcpView({name: 'Trace waterfall', tool: 'show_trace', uri: WATERFALL}),
	layerMcpView({name: 'Trace span', tool: 'trace_span', uri: SPAN_VIEW})
)
