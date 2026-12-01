import {Array, Boolean, DateTime, Equal, Option, Order, Schema, String, pipe} from 'effect'

import type {RowData, ToolbarAction} from '@deslop/components/model'
import {compactCountOf, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {timeFrameLabel, timeFrameMenu} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {ScopeRoute, levelOf, rangeOf} from '#reads'

import {AppName, Operation, Runtime, SpanId, TraceId} from '#telemetry/contract.ts'
import type {Overview} from '#telemetry/contract.ts'

const SIDES: Record<Runtime, string> = {ci: 'CI', mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type OperationKey = typeof OperationKey.Type
export const OperationKey = Schema.Struct({app: AppName, name: Operation.fields.name, runtime: Runtime})
export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

function selectionIn(search: Search) {
	return Option.map(
		Option.all({app: search.source, name: search.operation, runtime: search.side}),
		operation => ({operation, spanId: search.span, traceId: search.trace}) satisfies Selection
	)
}

// The URL a selection produces in the given pane; a pick keeps the pane it was made in and the page's time frame.
export function select(search: Search, selection: Selection, pane: Option.Option.Value<Search['pane']>) {
	return {
		operation: Option.some(selection.operation.name),
		pane: Option.some(pane),
		range: search.range,
		side: Option.some(selection.operation.runtime),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId
	} satisfies Search
}

// The bar chooses one app at a time and clears the selection it no longer contains; choosing the chosen app again changes nothing.
export function sourceSearch(search: Search, app: AppName) {
	if (Option.contains(search.source, app)) return search
	return {
		...search,
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		source: Option.some(app),
		span: Option.none(),
		trace: Option.none()
	}
}

export function routeDepth(route: ScopeRoute, iphone = false) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search, iphone)
}

export function parentSearch(search: Search, iphone: boolean, dismissed: boolean) {
	if (!dismissed && Option.isSome(search.trace)) {
		if (Option.isSome(search.span)) return {...search, pane: Option.some('Trace' as const), span: Option.none()}
		if (iphone && Option.isSome(search.operation)) {
			return {...search, pane: Option.some('Traces' as const), trace: Option.none()}
		}
	}
	return {
		...search,
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

export function sameParent(previous: ScopeRoute, target: ScopeRoute, iphone: boolean) {
	return (
		routeDepth(previous, iphone) === routeDepth(target, iphone) &&
		rangeOf(previous.search) === rangeOf(target.search) &&
		(Option.isNone(previous.search.source) || Equal.equals(previous.search.source, target.search.source)) &&
		Equal.equals(previous.search.operation, target.search.operation) &&
		Equal.equals(previous.search.side, target.search.side) &&
		Equal.equals(previous.search.trace, target.search.trace)
	)
}

// The app a plain open lands on: the one whose newest failed trace is newest, else the first tab.
function openingApp(overview: Overview) {
	return pipe(
		Array.flatMap(overview.apps, app =>
			Array.flatMap(app.operations, operation =>
				Array.getSomes(
					Array.map(operation.traces, trace => Option.map(trace.failure, () => ({app: app.name, start: trace.start})))
				)
			)
		),
		Array.match({
			onEmpty: () => Option.none<{app: AppName; start: DateTime.Utc}>(),
			onNonEmpty: entries =>
				Option.some(
					Array.max(
						entries,
						Order.mapInput(DateTime.Order, entry => entry.start)
					)
				)
		}),
		Option.map(entry => entry.app),
		Option.orElse(() => Option.map(Array.head(overview.apps), app => app.name))
	)
}

type ActiveOperation = {app: Overview['apps'][number]; operation: Operation}

// One app's operations, in the overview's order: failing first, then most recently seen.
function operationsOf(overview: Overview, source: Option.Option<AppName>) {
	return pipe(
		overview.apps,
		Array.filter((app: Overview['apps'][number]) => Option.contains(source, app.name)),
		Array.flatMap((app: Overview['apps'][number]) => Array.map(app.operations, operation => ({app, operation})))
	)
}

function findOperation(overview: Overview, key: OperationKey) {
	return pipe(
		overview.apps,
		Array.findFirst(app => app.name === key.app),
		Option.flatMap(app =>
			pipe(
				app.operations,
				Array.findFirst(operation => operation.runtime === key.runtime && operation.name === key.name),
				Option.map(operation => ({app, operation}))
			)
		)
	)
}

// A quiet frame is not a missing trace: retain explicit URL ids for the detail reader; defaults apply only without a trace id.
export function selectionOf(overview: Option.Option<Overview>, search: Search, opened: Option.Option<AppName>) {
	const requested = Option.map(search.trace, id => TraceId.make(String.toLowerCase(id)))
	const selection = selectionIn({...search, source: Option.orElse(search.source, () => opened)})
	const source = pipe(
		search.source,
		Option.orElse(() =>
			Option.filter(
				opened,
				name =>
					Option.isSome(requested) ||
					Option.exists(overview, current => Array.some(current.apps, app => app.name === name))
			)
		),
		Option.orElse(() => Option.flatMap(overview, openingApp))
	)
	const activeOperation = pipe(
		Option.map(selection, selected => selected.operation),
		Option.flatMap(key => Option.flatMap(overview, current => findOperation(current, key))),
		Option.filter(active => Option.contains(source, active.app.name)),
		Option.orElse(() =>
			Boolean.match(Option.isSome(requested), {
				onFalse: () =>
					pipe(
						overview,
						Option.filter(() => Option.isNone(search.operation)),
						Option.flatMap(current => Array.head(operationsOf(current, source)))
					),
				onTrue: () => Option.none<ActiveOperation>()
			})
		)
	)
	const activeKey = pipe(
		activeOperation,
		Option.map(active => ({app: active.app.name, name: active.operation.name, runtime: active.operation.runtime})),
		Option.orElse(() => Option.map(selection, selected => selected.operation))
	)
	const listed = Option.flatMap(activeOperation, active =>
		Option.match(requested, {
			onNone: () => Array.head(active.operation.traces),
			onSome: id => Array.findFirst(active.operation.traces, trace => trace.id === id)
		})
	)
	const activeTrace = pipe(
		requested,
		Option.orElse(() => Option.map(listed, trace => trace.id)),
		Option.map(id => ({id, summary: listed}))
	)
	const pickedSpan = pipe(
		search.span,
		Option.filter(() => Option.isSome(requested)),
		Option.map(span => ({
			spanId: SpanId.make(String.toLowerCase(span.spanId)),
			traceId: TraceId.make(String.toLowerCase(span.traceId))
		}))
	)
	return {activeKey, activeOperation, activeTrace, pickedSpan, source}
}

// A deliberate operation or trace stays selected even if its rows are outside this time frame.
export function shownSearch(search: Search, source: Option.Option<AppName>) {
	return {...search, source: Option.orElse(search.source, () => source)}
}

function operationId(key: OperationKey) {
	return `operation:${key.app}:${key.runtime}:${key.name}`
}

export function problemDot(failed: boolean, reason: string) {
	if (failed) return {problem: {reason, status: 'error' as const}}
	return {}
}

// One row per operation of the chosen app, with the id its selection carries and the failure a hover names.
export function operationRows(overview: Option.Option<Overview>, source: Option.Option<AppName>) {
	return pipe(
		overview,
		Option.map(value => operationsOf(value, source)),
		Option.getOrElse(Array.empty),
		Array.map(entry => {
			const key = {app: entry.app.name, name: entry.operation.name, runtime: entry.operation.runtime}
			const side = SIDES[entry.operation.runtime]
			const count = compactCountOf(entry.operation.count)
			const countWithFailures = Boolean.match(entry.operation.failures > 0, {
				onFalse: () => count,
				onTrue: () => `${compactCountOf(entry.operation.failures)}/${count}`
			})
			const failure = pipe(
				entry.operation.traces,
				Array.findFirst(trace => Option.isSome(trace.failure)),
				Option.flatMap(trace => trace.failure)
			)
			const reason = Option.match(failure, {
				onNone: () => `${compactCountOf(entry.operation.failures)} failed`,
				onSome: error => `Failed in ${error.span}`
			})
			return {
				failed: entry.operation.failures > 0,
				hint: Option.match(failure, {
					onNone: () => reason,
					onSome: error =>
						Option.match(error.error, {onNone: () => reason, onSome: message => `${reason} · ${message}`})
				}),
				item: {
					id: operationId(key),
					line: Boolean.match(entry.operation.failures > 0, {onFalse: () => side, onTrue: () => reason}),
					title: entry.operation.name,
					trailing: `${countWithFailures} · ${durationOf(entry.operation.p50Ms)}`
				} satisfies RowData,
				key
			}
		})
	)
}

export function activeOperationId(key: Option.Option<OperationKey>) {
	return Option.map(key, operationId)
}

// The picker tile's line: the time frame the clock button chose.
export function rangeLabel(range: TimeFrame) {
	return timeFrameLabel(range)
}

// The apps the picker offers, the chosen one marked.
export function appChoices(knownSources: readonly AppName[], source: Option.Option<AppName>) {
	return Array.map(
		[...knownSources, ...Option.toArray(Option.filter(source, name => !Array.contains(knownSources, name)))],
		name => ({active: Option.contains(source, name), id: `app:${name}`, name})
	)
}

// The bar's range menu.
export function controls(range: TimeFrame) {
	return [
		{id: 'ranges', label: `Range: ${range}`, menu: timeFrameMenu(range, frame => `range:${frame}`), symbol: 'clock'}
	] satisfies readonly ToolbarAction[]
}
