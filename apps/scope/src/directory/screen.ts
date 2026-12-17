import {Array, DateTime, Function, Option, Order, String, Struct, pipe} from 'effect'

import {agoOf, durationOf, inZone} from '@deslop/components/format'

import type {ListOverview, Search} from '#reads'
import {ScopeRoute} from '#reads'

import {STATE_INFO, appTitle} from '#activity/shared.ts'
import {metricSearch} from '#metrics/screen.ts'
import {SIDES, appSearch, logSearch, overviewSearch, select, traceSearch} from '#operations/screen.ts'
import type {ActiveOperation} from '#operations/screen.ts'
import {OperationKey, type AppName, type OperationState, type SpanId, type TraceId} from '#telemetry/contract.ts'
import {failureWords} from '#telemetry/screen.ts'
import {OPERATION_STATE_RANK} from '#telemetry/shared.ts'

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

// Every operation of the range beside its app's name.
function operationsOf(overview: Option.Option<ListOverview>) {
	return pipe(
		overview,
		Option.match({onNone: Array.empty<ListOverview['apps'][number]>, onSome: Struct.get('apps')}),
		Array.flatMap(app => Array.map(app.operations, operation => ({app: app.name, operation})))
	)
}

// What failed in the range, the worst first and then the latest: each failing operation once, by its latest failed trace, which opens at once with the failing span named.
export function problemsOf(overview: Option.Option<ListOverview>, now: DateTime.Utc) {
	return pipe(
		operationsOf(overview),
		Array.flatMap(found =>
			Array.flatMap(found.operation.traces, trace =>
				pipe(
					trace.failure,
					Option.map(failure => ({...found, failure, trace})),
					Option.toArray
				)
			)
		),
		Array.sortBy(
			Order.mapInput(
				Order.Number,
				(found: {readonly operation: {readonly state: OperationState}}) => OPERATION_STATE_RANK[found.operation.state]
			),
			Order.mapInput(
				Order.flip(DateTime.Order),
				(found: {readonly trace: {readonly start: DateTime.Utc}}) => found.trace.start
			)
		),
		Array.dedupeWith((one, other) => one.app === other.app && one.operation === other.operation),
		Array.map(found => ({
			age: agoOf(found.trace.start, now),
			app: appTitle(found.app),
			appName: found.app,
			cause: Array.join([found.failure.span, ...Option.toArray(Option.map(found.failure.error, failureWords))], ' · '),
			// How long the failed run took, as the home's row ends.
			duration: durationOf(found.trace.duration),
			id: `problem:${found.trace.id}`,
			name: found.operation.name,
			state: STATE_INFO[found.operation.state],
			trace: found.trace.id
		}))
	)
}

// What the Runs page's search finds: every operation of the range whose name or app holds the text, the worst first, then by app and name, each opening its runs.
export function operationRows(overview: Option.Option<ListOverview>, query: string) {
	const text = String.toLowerCase(String.trim(query))
	return pipe(
		operationsOf(overview),
		Array.map(found => {
			const key = OperationKey.make({app: found.app, name: found.operation.name, runtime: found.operation.runtime})
			return {
				app: found.app,
				id: OperationKey.id(key),
				key,
				name: found.operation.name,
				side: SIDES[found.operation.runtime],
				state: found.operation.state
			}
		}),
		Array.filter(
			found =>
				String.isEmpty(text) ||
				String.includes(String.toLowerCase(found.name), text) ||
				String.includes(String.toLowerCase(appTitle(found.app)), text)
		),
		Array.sort(
			Order.combineAll<{readonly app: AppName; readonly name: string; readonly state: OperationState}>([
				Order.mapInput(Order.Number, found => OPERATION_STATE_RANK[found.state]),
				Order.mapInput(Order.String, found => found.app),
				Order.mapInput(Order.String, found => found.name)
			])
		),
		Array.map(found => ({...found, state: STATE_INFO[found.state]}))
	)
}
