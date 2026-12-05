import {Array, Boolean, Equal, Option, Schema, String, pipe, DateTime, Effect, Function, Order} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import type {RowData, ToolbarAction} from '@deslop/components/model'
import {workspaceNavigation} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {compactCountOf, durationOf} from '@deslop/runtime/shared/format'
import {Account} from '@deslop/runtime/shared/schema'
import {timeFrameLabel, timeFrameMenu, TimeFrame} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {ScopeRoute, levelOf, openingApp, rangeOf, ListOverview, ScopeReadFailure} from '#reads'

import {Activity} from '#activity/contract.ts'
import {AppName, Operation, Runtime, SpanId, TraceId, SpanLocator, TraceRead, rangeStart} from '#telemetry/contract.ts'
import {DiagnosticStates, DiagnosticUpdate, LogDirection, LogScope, diagnosticReads} from '#telemetry/screen.ts'

export const SIDES: Record<Runtime, string> = {ci: 'CI', mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type OperationKey = typeof OperationKey.Type
const OperationKey = Schema.Struct({app: AppName, name: Operation.fields.name, runtime: Runtime})
export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

export function directorySource(search: Search) {
	if (search.all === '1') return Option.none<AppName>()
	return search.source
}

// The URL a selection produces in the given pane; a pick keeps the pane it was made in and the page's time frame.
export function select(search: Search, selection: Selection, pane: Option.Option.Value<Search['pane']>) {
	return {
		...Boolean.match(Option.isNone(directorySource(search)), {
			onFalse: () => ({}),
			onTrue: () => ({all: '1' as const})
		}),
		operation: Option.some(selection.operation.name),
		pane: Option.some(pane),
		range: search.range,
		side: Option.some(selection.operation.runtime),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId
	} satisfies Search
}

export function logSearch(search: Search, target: {trace: TraceId; span: Option.Option<SpanId>}): Search {
	return {
		...search,
		operation: Option.none(),
		pane: Option.some(
			Boolean.match(Option.isSome(target.span), {
				onFalse: Function.constant('Trace' as const),
				onTrue: Function.constant('Span' as const)
			})
		),
		side: Option.none(),
		span: Option.map(target.span, spanId => ({spanId, traceId: target.trace})),
		trace: Option.some(target.trace)
	}
}

// The filter knows which app the operation belongs to even when All is selected.
export function sourceSearch(search: Search, source: Option.Option<AppName>) {
	if (Equal.equals(directorySource(search), source)) return search
	return {
		...Option.match(source, {onNone: () => ({all: '1' as const}), onSome: () => ({})}),
		operation: Option.none(),
		pane: Option.some('Operations' as const),
		range: search.range,
		side: Option.none(),
		source,
		span: Option.none(),
		trace: Option.none()
	} satisfies Search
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
		pane: Option.some('Operations' as const),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

export type ActiveOperation = {
	app: ListOverview['apps'][number]
	operation: ListOverview['apps'][number]['operations'][number]
}

// One app's operations, in the overview's order: failing first, then most recently seen.
function operationsOf(overview: ListOverview, source: Option.Option<AppName>) {
	return pipe(
		overview.apps,
		Array.filter((app: ListOverview['apps'][number]) => Option.isNone(source) || Option.contains(source, app.name)),
		Array.flatMap((app: ListOverview['apps'][number]) => Array.map(app.operations, operation => ({app, operation}))),
		Array.sortWith(row => row.operation.failures > 0, Order.flip(Order.Boolean))
	)
}

// A quiet frame is not a missing trace: retain explicit URL ids for the detail reader; defaults apply only without a trace id.
// fallow-ignore-next-line unused-export -- The selection test chooses source and range without mounting the screen.
export function selectionOf(overview: Option.Option<ListOverview>, search: Search, opened: Option.Option<AppName>) {
	const requested = Option.map(search.trace, id => TraceId.make(String.toLowerCase(id)))
	const selection = Option.map(
		Option.all({app: Option.orElse(search.source, () => opened), name: search.operation, runtime: search.side}),
		operation => ({operation, spanId: search.span, traceId: search.trace}) satisfies Selection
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
		Option.map(selection, selected => selected.operation),
		Option.flatMap(key => {
			const chosen = Option.getOrUndefined(
				Array.findFirst(Option.getOrUndefined(overview)?.apps ?? [], candidate => candidate.name === key.app)
			)
			if (chosen === undefined) return Option.none<ActiveOperation>()
			return pipe(
				chosen.operations,
				Array.findFirst(operation => operation.runtime === key.runtime && operation.name === key.name),
				Option.map(operation => ({app: chosen, operation}))
			)
		}),
		Option.filter(active => Option.isNone(directorySource(search)) || Option.contains(source, active.app.name)),
		Option.orElse(() =>
			Boolean.match(Option.isSome(requested), {
				onFalse: () =>
					pipe(
						overview,
						Option.filter(() => Option.isNone(search.operation)),
						Option.flatMap(current => Array.head(operationsOf(current, directorySource(search))))
					),
				onTrue: () => Option.none<ActiveOperation>()
			})
		)
	)
	// A deliberate operation or trace stays selected even if its rows are outside this time frame.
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

	return {
		activeKey,
		activeOperation,
		activeTrace: pipe(
			requested,
			Option.orElse(() => Option.map(listed, trace => trace.id)),
			Option.map(id => ({id, summary: listed}))
		),
		pickedSpan: pipe(
			search.span,
			Option.filter(() => Option.isSome(requested)),
			Option.map(span => ({
				spanId: SpanId.make(String.toLowerCase(span.spanId)),
				traceId: TraceId.make(String.toLowerCase(span.traceId))
			}))
		),
		source
	}
}

function operationId(key: OperationKey) {
	return `operation:${key.app}:${key.runtime}:${key.name}`
}

export function problemDot(failed: boolean, reason: string) {
	if (failed) return {problem: {reason, status: 'error' as const}}
	return {}
}

// One row per operation of the chosen app, with the id its selection carries and the failure a hover names.
export function operationRows(overview: Option.Option<ListOverview>, source: Option.Option<AppName>) {
	return pipe(
		overview,
		Option.map(value => operationsOf(value, source)),
		Option.getOrElse(Array.empty),
		Array.map(entry => {
			const key = {app: entry.app.name, name: entry.operation.name, runtime: entry.operation.runtime}
			const side = SIDES[entry.operation.runtime]
			const count = compactCountOf(entry.operation.count)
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
				count: `${compactCountOf(entry.operation.failures)} / ${count}`,
				failed: entry.operation.failures > 0,
				hint: Option.match(failure, {
					onNone: () => reason,
					onSome: error =>
						Option.match(error.error, {onNone: () => reason, onSome: message => `${reason} · ${message}`})
				}),
				item: {
					id: operationId(key),
					line: Boolean.match(entry.operation.failures > 0, {onFalse: () => side, onTrue: () => reason}),
					title: entry.operation.name
				} satisfies RowData,
				key,
				latency: durationOf(entry.operation.p50Ms)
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

export const COPY_MENU = {
	id: 'trace-menu',
	label: 'Trace options',
	menu: [{id: 'copy-trace', label: 'Copy trace link'}],
	symbol: 'ellipsis'
} satisfies ToolbarAction

export const OVERVIEW_NOTICE = {failed: 'Couldn’t load operations', stale: 'Couldn’t refresh operations'}
export const ACTIVITY_NOTICE = {failed: 'Couldn’t load activity', stale: 'Couldn’t refresh activity'}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
const ActivityRead = AsyncResult.Schema({error: ScopeReadFailure, success: Activity})
const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: ListOverview})
const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type Model = typeof Model.Type
export const Model = Schema.Struct({
	account: AccountRead,
	activity: ActivityRead,
	chartWidth: Schema.Finite,
	copyFeedback: Schema.UndefinedOr(Schema.String),
	diagnostics: DiagnosticStates,
	// The activity of the range left, which the iPhone's board keeps drawing until the new range's arrives.
	held: Schema.UndefinedOr(Schema.Struct({activity: Activity, range: TimeFrame})),
	interactiveRange: Schema.optionalKey(Schema.Literal(true)),
	interactiveTrace: Schema.optionalKey(Schema.Literal(true)),
	knownSources: Schema.Array(AppName),
	opened: Schema.Option(AppName),
	overview: OverviewRead,
	picking: Schema.Boolean,
	route: ScopeRoute,
	savedSignOut: Schema.optionalKey(Schema.Boolean),
	trace: Schema.optionalKey(Schema.Struct({id: TraceId, result: TimelineResult}))
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	Action: {id: Schema.String},
	Activity: {range: TimeFrame, result: ActivityRead},
	Back: {},
	CopyFeedback: {text: Schema.optionalKey(Schema.String)},
	Diagnostic: DiagnosticUpdate.fields,
	LogPage: {direction: LogDirection, scope: LogScope},
	LogTarget: {span: Schema.Option(SpanId), trace: TraceId},
	OpenLink: {url: Schema.String},
	Operation: {operation: OperationKey},
	Overview: {range: TimeFrame, result: OverviewRead},
	Picker: {open: Schema.Boolean},
	Resize: {width: Schema.Finite},
	Route: {route: ScopeRoute},
	Span: {locator: SpanLocator},
	Trace: {id: TraceId},
	TraceRead: {id: TraceId, result: TimelineResult}
})

export const ExpireCopyFeedback = Command.make('Scope/ExpireCopyFeedback', {args: {}}, () =>
	Effect.as(Effect.sleep('3 seconds'), Message.CopyFeedback({}))
)

export function selectionFor(model: Model) {
	return selectionOf(AsyncResult.value(model.overview), model.route.search, model.opened)
}

export function pickedTraceOf(model: Model) {
	if (routeDepth(model.route) === undefined) return Option.none<TraceId>()
	return Option.map(selectionFor(model).activeTrace, trace => trace.id)
}

export function traceReadOf(model: Model) {
	const id = pickedTraceOf(model)
	if (model.trace !== undefined && Option.contains(id, model.trace.id)) return model.trace.result
	return AsyncResult.initial()
}

export function diagnosticsFor(model: Model) {
	return diagnosticReads(AsyncResult.value(traceReadOf(model)), selectionFor(model).pickedSpan, model.diagnostics)
}

export function searchForRange(model: Model, range: TimeFrame, now: DateTime.Utc) {
	const cutoff = rangeStart(range, now)
	const current: Search = model.route.search
	if (Option.isSome(current.trace)) return {...current, range: Option.some(range)}

	if (
		Option.exists(
			selectionFor(model).activeTrace,
			trace => !Option.exists(trace.summary, summary => DateTime.isLessThan(summary.start, cutoff))
		)
	) {
		return {...current, range: Option.some(range)}
	}
	return {
		...current,
		pane: Option.map(current.pane, pane =>
			Boolean.match(pane === 'Operations', {
				onFalse: Function.constant('Traces' as const),
				onTrue: Function.constant(pane)
			})
		),
		range: Option.some(range),
		span: Option.none(),
		trace: Option.none()
	}
}

// One screen per host: the iPhone shows an operation's traces, a trace and a span on pages of their own.
export function scopeNavigation(iphone: boolean) {
	return workspaceNavigation(
		ScopeRoute,
		route => routeDepth(route, iphone),
		(previous, target) =>
			routeDepth(previous, iphone) === routeDepth(target, iphone) &&
			rangeOf(previous.search) === rangeOf(target.search) &&
			previous.search.all === target.search.all &&
			(Option.isNone(previous.search.source) || Equal.equals(previous.search.source, target.search.source)) &&
			Equal.equals(previous.search.operation, target.search.operation) &&
			Equal.equals(previous.search.side, target.search.side) &&
			Equal.equals(previous.search.trace, target.search.trace)
	)
}
