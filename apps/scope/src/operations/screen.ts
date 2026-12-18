import type {DateTime} from 'effect'
import {Array, Equal, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {
	Action,
	ScopeRoute,
	appPageOf,
	levelOf,
	openingApp,
	rangeOf,
	viewOf,
	ListOverview,
	ScopeReadFailure
} from '#reads'

import {Hour, Incidents} from '#activity/contract.ts'
import {incidentOf, replayFirst} from '#activity/shared.ts'
import {MetricDetail, MetricList} from '#metrics/contract.ts'
import {AppName, OperationKey, SpanId, SpanLocator, TimelineQuery, TraceId, TraceRead} from '#telemetry/contract.ts'
import type {Runtime} from '#telemetry/contract.ts'
import {DiagnosticStates, DiagnosticUpdate, LogScope, diagnosticReads} from '#telemetry/screen.ts'

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

export function directorySource(search: Search) {
	if (Option.isSome(search.all)) return Option.none<AppName>()
	return search.source
}

// The URL a selection produces in the given pane; a pick keeps the pane it was made in and the page's time frame.
export function select(search: Search, selection: Selection, pane: Option.Option.Value<Search['pane']>) {
	return {
		all: Option.isNone(directorySource(search)) ? Option.some('1' as const) : Option.none(),
		incident: search.incident,
		metric: Option.none(),
		operation: Option.some(selection.operation.name),
		pane: Option.some(pane),
		range: search.range,
		// A runtime Scope could not tell is no side, so the address never says `side=unknown`.
		side: Option.liftPredicate(selection.operation.runtime, runtime => runtime !== 'unknown'),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId,
		view: Option.none()
	} satisfies Search
}

export function traceSearch(search: Search, id: TraceId): Search {
	return {...search, pane: Option.some('Trace' as const), span: Option.none(), trace: Option.some(id)}
}

export function logSearch(search: Search, target: {span: Option.Option<SpanId>; trace: TraceId}): Search {
	return {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.some(Option.isSome(target.span) ? ('Span' as const) : ('Trace' as const)),
		side: Option.none(),
		span: Option.map(target.span, spanId => SpanLocator.make({spanId, traceId: target.trace})),
		trace: Option.some(target.trace)
	}
}

export function routeDepth(route: ScopeRoute) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search)
}

export function parentSearch(search: Search, options: {readonly dismissed: boolean}) {
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.operation)) {
		return {...search, pane: Option.some('Traces' as const), span: Option.none(), trace: Option.none()}
	}
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.span)) {
		return {...search, pane: Option.some('Trace' as const), span: Option.none()}
	}
	// Back lands where the item was opened: an app's runs, logs or metrics, else the home, whose replayed hour stays. An app's logs or metrics, left themselves, return to the home: no view lists every app's.
	const view = viewOf(search)
	const leaving = {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none(),
		view: view === 'operations' ? Option.none() : Option.some(view)
	}
	if (appPageOf(leaving) && !appPageOf(search)) return leaving
	const opened = Option.isSome(search.metric) || Option.isSome(search.operation) || Option.isSome(search.trace)
	if (view !== 'operations' && opened && Option.isSome(directorySource(leaving))) return leaving
	return {...leaving, all: Option.none(), source: Option.none(), view: Option.none()}
}

// The URL of an app's operations, opened from the sidebar or overview.
export function appSearch(search: Search, app: AppName): Search {
	return {
		...parentSearch(search, {dismissed: true}),
		all: Option.none(),
		pane: Option.none(),
		source: Option.some(app),
		view: Option.none()
	}
}

// The URL of the All apps timeline overview; `open` sets `pane=Overview` so folded views open the detail column and preserve it across folds.
export function overviewSearch(search: Search, options: {readonly open?: boolean} = {}): Search {
	return {
		...parentSearch(search, {dismissed: true}),
		all: Option.none(),
		pane: options.open === true ? Option.some('Overview' as const) : Option.none(),
		source: Option.none(),
		view: Option.none()
	}
}

// The home replaying an incident's hour, or back to the live hour; a second choice of the same incident returns to live.
export function incidentSearch(search: Search, trace: Option.Option<TraceId>): Search {
	return {...search, incident: Option.filter(trace, id => !Option.contains(search.incident, id))}
}

export type ActiveOperation = {
	app: ListOverview['apps'][number]
	operation: ListOverview['apps'][number]['operations'][number]
}

// A quiet frame is not a missing trace: retain explicit URL ids for the detail reader; never auto-open an intrusive trace at launch.
export function selectionOf(overview: Option.Option<ListOverview>, search: Search, opened: Option.Option<AppName>) {
	const requested = search.trace
	const selection = Option.map(
		Option.all({
			app: Option.orElse(search.source, () => opened),
			name: search.operation,
			// An address without a side names an operation whose runtime Scope could not tell.
			runtime: Option.orElse(search.side, () => Option.some('unknown' as const))
		}),
		key => ({operation: OperationKey.of(key), spanId: search.span, traceId: search.trace}) satisfies Selection
	)
	const source = pipe(
		search.source,
		Option.orElse(() =>
			Option.filter(
				opened,
				name =>
					Option.isSome(requested) || Array.some(Option.getOrUndefined(overview)?.apps ?? [], app => app.name === name)
			)
		),
		Option.orElse(() => Option.flatMap(overview, openingApp))
	)
	const activeOperation = pipe(
		Option.map(selection, Struct.get('operation')),
		Option.flatMap(key => {
			const chosen = Option.getOrUndefined(
				Array.findFirst(Option.getOrUndefined(overview)?.apps ?? [], candidate => candidate.name === key.app)
			)
			if (Predicate.isUndefined(chosen)) return Option.none<ActiveOperation>()
			return pipe(
				chosen.operations,
				Array.findFirst(operation => operation.runtime === key.runtime && operation.name === key.name),
				Option.map(operation => ({app: chosen, operation}))
			)
		}),
		Option.filter(active => Option.isNone(directorySource(search)) || Option.contains(source, active.app.name))
	)
	// A deliberate operation or trace stays selected even if its rows are outside this time frame.
	const activeKey = pipe(
		activeOperation,
		Option.map(active =>
			OperationKey.make({app: active.app.name, name: active.operation.name, runtime: active.operation.runtime})
		),
		Option.orElse(() => Option.map(selection, Struct.get('operation')))
	)
	const listed = Option.flatMap(activeOperation, active =>
		Array.findFirst(active.operation.traces, trace => Option.contains(requested, trace.id))
	)

	return {
		activeKey,
		activeOperation,
		activeTrace: Option.map(requested, id => ({id, summary: listed})),
		pickedSpan: Option.filter(search.span, () => Option.isSome(requested)),
		source
	}
}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
export type HourRead = typeof HourRead.Type
export const HourRead = AsyncResult.Schema({error: ScopeReadFailure, success: Hour})
export type IncidentsRead = typeof IncidentsRead.Type
export const IncidentsRead = AsyncResult.Schema({error: ScopeReadFailure, success: Incidents})
export type OverviewRead = typeof OverviewRead.Type
export const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: ListOverview})
export type MetricDetailRead = typeof MetricDetailRead.Type
export const MetricDetailRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricDetail})
export type MetricListRead = typeof MetricListRead.Type
export const MetricListRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricList})
export type TimelineResult = typeof TimelineResult.Type
export const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The Effect UI model, which updates apply by spreading records.
export const Model = Schema.Struct({
	account: AccountRead,
	diagnostics: DiagnosticStates,
	// The hour the home draws, by its first minute or none for the last hour.
	hour: Schema.Struct({first: Schema.Option(Schema.Int), result: HourRead}),
	incidents: IncidentsRead,
	// The metric the URL names, with the range it was read for.
	metric: Schema.OptionFromOptionalKey(
		Schema.Struct({app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead})
	),
	metrics: MetricListRead,
	opened: Schema.Option(AppName),
	overview: OverviewRead,
	route: ScopeRoute,
	savedSignOut: Schema.Boolean,
	trace: Schema.OptionFromOptionalKey(Schema.Struct({id: TraceId, result: TimelineResult})),
	tracePageIndex: Schema.Natural
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	Action: {id: Action},
	App: {app: AppName},
	Back: {},
	Diagnostic: DiagnosticUpdate.fields,
	Hour: {first: Schema.Option(Schema.Int), result: HourRead},
	// An incident chosen on the home, or none to return to the live hour.
	Incident: {trace: Schema.Option(TraceId)},
	Incidents: {result: IncidentsRead},
	LogPage: {scope: LogScope},
	LogTarget: {span: Schema.Option(SpanId), trace: TraceId},
	Metric: {app: AppName, name: Schema.String},
	MetricRead: {app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead},
	Metrics: {range: TimeFrame, result: MetricListRead},
	OpenLink: {url: Schema.String},
	Operation: {operation: OperationKey},
	Overview: {range: TimeFrame, result: OverviewRead},
	OverviewPage: {open: Schema.Boolean},
	Route: {route: ScopeRoute},
	Trace: {id: TraceId},
	TracePage: {page: Schema.Natural},
	TraceRead: {query: TimelineQuery, result: TimelineResult}
})

// The first minute of the hour the home replays, or none for the last hour: the chosen incident's, once it is read.
export function hourFirst(model: Model, now: DateTime.DateTime) {
	return pipe(
		AsyncResult.value(model.incidents),
		Option.flatMap(read => incidentOf(read.incidents, model.route.search.incident)),
		Option.map(incident => replayFirst(incident, now))
	)
}

export function selectionFor(model: Model) {
	return selectionOf(AsyncResult.value(model.overview), model.route.search, model.opened)
}

export function activeAppOf(search: Search) {
	if (viewOf(search) !== 'operations' || Option.isSome(search.all)) return Option.none<AppName>()
	return search.source
}

function pickedTrace(model: Model, selected: ReturnType<typeof selectionFor>) {
	if (Predicate.isUndefined(routeDepth(model.route))) return Option.none<TraceId>()
	return Option.map(selected.activeTrace, Struct.get('id'))
}

// The selection, its trace and the trace's read and diagnostics, from one selection.
export function traceReadsOf(model: Model) {
	const selected = selectionFor(model)
	const id = pickedTrace(model, selected)
	const read = pipe(
		model.trace,
		Option.filter(trace => Option.contains(id, trace.id)),
		Option.match({onNone: () => AsyncResult.initial(), onSome: trace => trace.result})
	)
	return {diagnostics: diagnosticReads(AsyncResult.value(read), model.diagnostics), id, read, selected}
}

export function scopeNavigation() {
	return workspaceNavigation(
		ScopeRoute,
		route => Option.fromUndefinedOr(routeDepth(route)),
		(previous, target) =>
			routeDepth(previous) === routeDepth(target) &&
			rangeOf(previous.search) === rangeOf(target.search) &&
			Equal.equals(previous.search.all, target.search.all) &&
			Equal.equals(previous.search.metric, target.search.metric) &&
			(Option.isNone(previous.search.source) || Equal.equals(previous.search.source, target.search.source)) &&
			Equal.equals(previous.search.operation, target.search.operation) &&
			Equal.equals(previous.search.side, target.search.side) &&
			Equal.equals(previous.search.trace, target.search.trace) &&
			viewOf(previous.search) === viewOf(target.search)
	)
}
