import {Array, Option, String, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'

import type {ScopeScreen} from '#app'
import type {Search} from '#reads'
import {ScopeRoute} from '#reads'

import {metricSearch} from '#metrics/screen.ts'
import {SIDES, appSearch, incidentSearch, logSearch, select} from '#operations/screen.ts'
import type {ActiveOperation} from '#operations/screen.ts'
import {MODES} from '#search/screen.ts'
import type {BrowserMode} from '#search/screen.ts'
import {TraceId} from '#telemetry/contract.ts'
import type {AppName, OperationKey, SpanId} from '#telemetry/contract.ts'

// Leave the other two destinations in the bar even while the search field is inactive.
export function toolbarOf(screen: ScopeScreen, current: BrowserMode) {
	return {
		...screen.toolbar,
		actions: [
			...pipe(
				MODES,
				Array.filter(mode => mode.id !== current),
				Array.map(mode =>
					Control.cases.Command.make({id: `view:${mode.id}`, label: mode.label, symbol: Option.some(mode.symbol)})
				)
			),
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

// Where the operation runs, such as `deploy · Server`, under its name in the detail's header.
export function operationLine(heading: Option.Option.Value<ReturnType<typeof operationHeading>>) {
	return pipe([heading.app, heading.side], Array.filter(String.isNonEmpty), Array.join(' · '))
}

// The URLs the web's rows link to: an app's operations, an incident's hour or the live one, an operation, a run of the opened operation by its row's id, the trace or span a log was written in, and a metric in the chosen range.
export function linksOf(search: Search, active: Option.Option<OperationKey>) {
	return {
		app: (app: AppName) => ScopeRoute.print(ScopeRoute.Home({search: appSearch(search, app)})),
		incident: (trace: Option.Option<TraceId>) =>
			ScopeRoute.print(ScopeRoute.Home({search: incidentSearch(search, trace)})),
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
		run: (id: string) =>
			ScopeRoute.print(
				ScopeRoute.Home({
					search: Option.match(active, {
						onNone: () => search,
						onSome: operation =>
							select(
								search,
								{
									operation,
									spanId: Option.none(),
									traceId: Option.some(TraceId.make(String.slice(id, 'trace:'.length)))
								},
								'Trace'
							)
					})
				})
			)
	}
}
