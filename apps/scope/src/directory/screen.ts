import {Array, DateTime, Function, Option, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'

import type {ScopeScreen} from '#app'
import type {Search} from '#reads'
import {ScopeRoute} from '#reads'

import {STATE_INFO, appTitle} from '#activity/shared.ts'
import {metricSearch} from '#metrics/screen.ts'
import {SIDES, appSearch, logSearch, overviewSearch, select, traceSearch} from '#operations/screen.ts'
import type {ActiveOperation} from '#operations/screen.ts'
import {MODES} from '#search/screen.ts'
import type {BrowserMode} from '#search/screen.ts'
import {OperationKey, type AppName, type SpanId, type TraceId} from '#telemetry/contract.ts'

// Keep each SwiftUI toolbar item mounted when its icon changes to Runs. Replacing the item can lose it during a fold.
export function toolbarOf(screen: ScopeScreen, current: BrowserMode) {
	const [runs, ...tools] = MODES
	return {
		...screen.toolbar,
		actions: [
			...Array.map(tools, tool => {
				const mode = tool.id === current ? runs : tool
				return Control.cases.Command.make({
					id: `toggle:${tool.id}`,
					label: mode.label,
					symbol: Option.some(mode.symbol)
				})
			}),
			...screen.toolbar.actions
		]
	} satisfies ToolbarOptions
}

// The opened operation's heading over its runs: its app, name and runtime.
export function operationHeading(active: Option.Option<ActiveOperation>) {
	return Option.map(active, found => ({
		app: found.app.name,

		key: {app: found.app.name, name: found.operation.name, runtime: found.operation.runtime},
		name: found.operation.name,

		side: SIDES[found.operation.runtime]
	}))
}

// Keep the app's operations beside a trace. Use the latest start, since runs
// in the overview arrive longest first.
export function operationSidebar(active: ActiveOperation) {
	const names = Array.groupBy(active.app.operations, Struct.get('name'))
	return {
		rows: Array.map(active.app.operations, operation => {
			const key = OperationKey.make({app: active.app.name, name: operation.name, runtime: operation.runtime})
			const name =
				(names[operation.name]?.length ?? 0) > 1 ? `${operation.name} · ${SIDES[operation.runtime]}` : operation.name
			const time = Array.match(operation.traces, {
				onEmpty: Function.constant(''),
				onNonEmpty: group => inZone(pipe(group, Array.map(Struct.get('start')), Array.max(DateTime.Order)), 'minute')
			})
			return {id: OperationKey.id(key), key, name, state: STATE_INFO[operation.state], time}
		}),
		title: appTitle(active.app.name)
	}
}

// Where the operation runs, such as `deploy · Server`, under its name in the detail's header.
export function operationLine(heading: Option.Option.Value<ReturnType<typeof operationHeading>>) {
	return pipe([heading.app, heading.side], Array.filter(String.isNonEmpty), Array.join(' · '))
}

// The URLs the web's rows link to: All apps overview, an app's operations, an operation, a run of the opened operation by its row's id, the trace or span a log was written in, and a metric.
export function linksOf(search: Search) {
	return {
		app: (app: AppName) => ScopeRoute.print(ScopeRoute.Home({search: appSearch(search, app)})),
		log: (trace: TraceId, span: Option.Option<SpanId>) =>
			ScopeRoute.print(ScopeRoute.Home({search: logSearch(search, {span, trace})})),
		metric: (metric: {readonly app: AppName; readonly name: string}) =>
			ScopeRoute.print(ScopeRoute.Home({search: metricSearch(search, metric)})),
		operation: (key: OperationKey) =>
			ScopeRoute.print(
				ScopeRoute.Home({
					search: select(search, {operation: key, spanId: Option.none(), traceId: Option.none()}, 'Traces')
				})
			),
		overview: (open = true) => ScopeRoute.print(ScopeRoute.Home({search: overviewSearch(search, {open})})),
		run: (id: TraceId) => ScopeRoute.print(ScopeRoute.Home({search: traceSearch(search, id)}))
	}
}
