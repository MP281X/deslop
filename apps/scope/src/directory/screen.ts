import {Array, Option, String} from 'effect'

import type {Press} from '@deslop/components/model'
import {compactCountFormat} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'
import type {Search} from '#reads'
import {ScopeRoute} from '#reads'

import {SIDES, logSearch, select} from '#operations/screen.ts'
import type {ActiveOperation, OperationKey} from '#operations/screen.ts'
import {TraceId} from '#telemetry/contract.ts'
import type {SpanId} from '#telemetry/contract.ts'

export function sourceFilters(screen: ScopeScreen) {
	return Array.map(
		[{active: Option.isNone(screen.directorySource), id: 'all-apps', name: 'All'}, ...screen.apps],
		app => ({...app, press: ((el, event) => screen.pickApp(el, event, app.id)) satisfies Press})
	)
}

// The opened operation's heading over its runs: its app, name and figures.
export function operationHeading(active: Option.Option<ActiveOperation>) {
	return Option.map(active, found => ({
		app: found.app.name,
		failures: found.operation.failures,
		failuresLabel: `${compactCountFormat.format(found.operation.failures)} failed`,
		key: {app: found.app.name, name: found.operation.name, runtime: found.operation.runtime},
		name: found.operation.name,
		runsLabel: `${compactCountFormat.format(found.operation.count)} runs`,
		side: SIDES[found.operation.runtime]
	}))
}

// The URLs the web's rows link to: an operation, a run of the opened operation by its row's id, and the trace or span a log was written in.
export function linksOf(search: Search, active: Option.Option<OperationKey>) {
	return {
		log: (trace: TraceId, span: Option.Option<SpanId>) =>
			ScopeRoute.print(ScopeRoute.Home({search: logSearch(search, {span, trace})})),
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
