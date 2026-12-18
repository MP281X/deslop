import {
	Array,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	HashSet,
	Layer,
	Option,
	Order,
	Predicate,
	Schema,
	Struct,
	SchemaGetter,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Route} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {
	blockingFailure,
	isDeniedCause,
	needsSignInCause,
	liveAtom,
	keepValueThroughOutages,
	reconnectOnDrop
} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView, isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {History} from '#activity/contract.ts'
import type {Section} from '#activity/shared.ts'
import {MetricDetail, MetricLabel, MetricList, MetricQuery} from '#metrics/contract.ts'
import type {DiagnosticQuery, SourceLogQuery, TimelineQuery} from '#telemetry/contract.ts'
import {
	AppName,
	Operation,
	OperationTrace,
	Overview,
	Runtime,
	SpanId,
	SpanLocator,
	TelemetryError,
	TraceId
} from '#telemetry/contract.ts'

export type ScopeReadFailure = typeof ScopeReadFailure.Type
export const ScopeReadFailure = Schema.Union([
	AuthError,
	TelemetryError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

// Live reads reopen on their own. Refusals need an account change and are handled by the shell.
export function readProblem(read: AsyncResult.AsyncResult<unknown, unknown>) {
	if (!AsyncResult.isFailure(read)) return undefined
	if (needsSignInCause(read.cause)) return 'Sign in to continue'
	if (isDeniedCause(read.cause)) return 'Use an account with access to Scope'
	if (isSavedRead(read)) return Option.getOrUndefined(savedNotice(read))
	if (
		Option.exists(
			Cause.findErrorOption(read.cause),
			error =>
				Schema.is(RpcClientError.RpcClientError)(error) && Schema.is(RpcClientError.RpcClientDefect)(error.reason)
		)
	) {
		return 'Update Scope to read this data'
	}
	return RECONNECTING
}

export function paneRead(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	if (Option.isSome(blockingFailure(read))) {
		return PaneRead.Failed({cause: readProblem(read) ?? RECONNECTING, noun})
	}
	return AsyncResult.isInitial(read) ? LOADING : READY
}

export function keptNotice(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.isNone(blockingFailure(read)) ? readProblem(read) : undefined
}

export type Action = typeof Action.Type
// What Scope's toolbar and Back name: Back from a detail. The pages are the section menu's and the sidebar's, never toolbar actions.
export const Action = Schema.Literal('dismissed')

export type RouteSpan = typeof RouteSpan.Type
export const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => SpanLocator.make({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => Tuple.make(span.traceId, ':', span.spanId))
	})
)

// The window every figure, list and search reads unless the range menu picks another: the last hour.
export const RANGE = '1h' satisfies TimeFrame

// The spans Scope's range menu offers, shortest first.
export type ScopeRange = typeof ScopeRange.Type
export const ScopeRange = Schema.Literals(['10m', '1h', '24h', '7d'])

const fields = {
	// On the Overview the app open under its row; on Logs and Metrics the one app they list.
	app: Schema.OptionFromOptionalKey(AppName),
	metric: Schema.OptionFromOptionalKey(Schema.String),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	// The window the figures, lists and searches read; none is the last hour.
	range: Schema.OptionFromOptionalKey(ScopeRange),
	side: Schema.OptionFromOptionalKey(Runtime),
	// The app of the route or metric open.
	source: Schema.OptionFromOptionalKey(AppName),
	span: Schema.OptionFromOptionalKey(RouteSpan),
	trace: Schema.OptionFromOptionalKey(TraceId),
	// The section shown, Logs or Metrics; none is the Overview.
	view: Schema.OptionFromOptionalKey(Schema.Literals(['logs', 'metrics']))
}

export const ScopeRoute = Route.union({
	Home: Route.make('/', {search: fields}),
	NotFound: Route.make('/*', {search: fields})
})

export type ScopeRoute = typeof ScopeRoute.Type
export type Search = ScopeRoute['search']

// The section the URL shows.
export function sectionOf(search: Search): Section {
	return Option.getOrElse(search.view, Function.constant('overview' as const))
}

// The window the URL reads.
export function rangeOf(search: Search): ScopeRange {
	return Option.getOrElse(search.range, () => RANGE)
}

// The URL of a section, with nothing open in it and its app dropped; the range chosen stays.
export function sectionSearch(section: Section, range: Search['range'] = Option.none()): Search {
	return {
		app: Option.none(),
		metric: Option.none(),
		operation: Option.none(),
		range,
		side: Option.none(),
		source: Option.none(),
		span: Option.none(),
		trace: Option.none(),
		view: section === 'overview' ? Option.none() : Option.some(section)
	}
}

// Whether the URL opens something beside or over the section: a route, a metric or a run.
export function opened(search: Search) {
	return Option.isSome(search.operation) || Option.isSome(search.metric) || Option.isSome(search.trace)
}

// The app the section narrows to or opens under its row: the URL's own, or the app a link without anything open names, as Deploy's links do.
export function appOf(search: Search) {
	return Option.orElse(search.app, () => Option.filter(search.source, () => !opened(search)))
}

// How deep the URL goes: a section, then a route, a metric or a run, then a run of the route or the span a log was written in.
export function levelOf(search: Search) {
	if (Option.isSome(search.trace) && (Option.isSome(search.operation) || Option.isSome(search.span))) return 2
	return opened(search) ? 1 : 0
}

export type ListOverview = typeof ListOverview.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A saved overview drops its traces; the live Overview and the saved one both satisfy this wider shape.
export const ListOverview = Overview.mapFields(() => ({
	apps: Schema.Array(
		Overview.fields.apps.value.mapFields(app => ({
			...app,
			operations: Schema.Array(Operation.mapFields(operation => ({...operation, traces: Schema.Array(OperationTrace)})))
		}))
	)
}))

// The order an operation's rows are kept in: failures first, then the newest.
const recentFirst = pipe(
	Order.flip(Order.Boolean),
	Order.mapInput((trace: OperationTrace) => Option.isSome(trace.failure)),
	Order.combine(Order.mapInput(Order.flip(DateTime.Order), (trace: OperationTrace) => trace.start))
)

// What the device keeps for the next launch, all of one range: the operations with a few safe trace rows, the runs, and the metrics and one metric's chart once read. No logs, spans, failure messages or trace labels.
export class SavedScope extends Schema.Class<SavedScope, {readonly brand: unique symbol}>('scope/SavedScope')({
	// Every app over the range, in 60 slots.
	history: Schema.OptionFromOptionalKey(History),
	metric: Schema.OptionFromOptionalKey(MetricDetail),
	metrics: Schema.OptionFromOptionalKey(MetricList),
	overview: ListOverview,
	range: TimeFrame
}) {
	// The live reads of the route, each read the route doesn't watch kept from the copy before when it is of the same range.
	static keep(
		current: {
			readonly history: Option.Option<History>
			readonly metric: Option.Option<MetricDetail>
			readonly metrics: Option.Option<MetricList>
			readonly overview: ListOverview
			readonly range: TimeFrame
		},
		previous: Option.Option<SavedScope>
	) {
		const kept = Option.filter(previous, copy => copy.range === current.range)
		return SavedScope.make({
			history: Option.orElse(current.history, () => Option.flatMap(kept, Struct.get('history'))),
			metric: pipe(
				current.metric,
				Option.orElse(() => Option.flatMap(kept, Struct.get('metric'))),
				// Its first ten labels of twenty values each, so one wide metric can't push the copy past its size.
				Option.map(detail =>
					MetricDetail.make(
						Struct.assign(detail, {
							labels: pipe(
								detail.labels,
								Array.take(10),
								Array.map(label => MetricLabel.make({key: label.key, values: Array.take(label.values, 20)}))
							)
						})
					)
				)
			),
			// The first two hundred metrics, failing first as the server orders them.
			metrics: pipe(
				current.metrics,
				Option.orElse(() => Option.flatMap(kept, Struct.get('metrics'))),
				Option.map(list => MetricList.make({metrics: Array.take(list.metrics, 200)}))
			),
			overview: {
				apps: Array.map(
					current.overview.apps,
					Struct.evolve({
						operations: Array.map(
							Struct.evolve({
								// Each operation's five most telling rows, failures then the newest, in the order the server sent them, with the timing and the span it broke at but not the failure's message or the trace's label.
								traces: traces => {
									const telling = HashSet.fromIterable(pipe(traces, Array.sort(recentFirst), Array.take(5)))
									return pipe(
										traces,
										Array.filter(trace => HashSet.has(telling, trace)),
										Array.map(trace =>
											OperationTrace.make({
												...Struct.pick(trace, ['duration', 'id', 'slowest', 'start']),
												failure: Option.map(trace.failure, failure => ({error: Option.none(), span: failure.span})),
												label: Option.none()
											})
										)
									)
								}
							})
						)
					})
				)
			},
			range: current.range
		})
	}

	// The metric a query names, when the copy is of its range.
	static metricOf(copy: SavedScope, query: MetricQuery) {
		return Option.filter(
			copy.metric,
			detail => copy.range === query.range && detail.app === query.app && detail.name === query.name
		)
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Scope/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const historyAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'activity.history', range))
	const overviewAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'telemetry.watch', range))
	// Scope's metrics are watched per range, and one metric's detail per app and name.
	const metricAtoms = Atom.family((query: MetricQuery) => liveAtom(shell, Client, 'metrics.read', query))
	const metricsAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'metrics.watch', range))
	// Only reads the route watches: the metrics are read only while their view or one metric is open.
	const saved = yield* deviceView(shell, SavedScope, ScopeRoute, (read, route, previous) => {
		if (!ScopeRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route.search)
		const overview = Option.getOrUndefined(read(overviewAtoms(range)))
		if (Predicate.isUndefined(overview)) return Option.none()
		const metric = Option.getOrUndefined(Option.all({app: route.search.source, name: route.search.metric}))
		return Option.some(
			SavedScope.keep(
				{
					history: read(historyAtoms(range)),
					metric: Predicate.isUndefined(metric)
						? Option.none()
						: read(metricAtoms(MetricQuery.make({...metric, range}))),
					metrics: sectionOf(route.search) === 'metrics' ? read(metricsAtoms(range)) : Option.none(),
					overview,
					range
				},
				previous
			)
		)
	})
	return {
		account: shell.account,
		diagnostic: Atom.family((query: DiagnosticQuery) => liveAtom(shell, Client, 'telemetry.diagnostic', query)),
		// Every app over a range as it moves on.
		history: Atom.family((range: TimeFrame) =>
			saved.read(historyAtoms(range), copy => (copy.range === range ? copy.history : Option.none()))
		),
		metric: Atom.family((query: MetricQuery) =>
			saved.read(metricAtoms(query), copy => SavedScope.metricOf(copy, query))
		),
		metrics: Atom.family((range: TimeFrame) =>
			saved.read(metricsAtoms(range), copy => (copy.range === range ? copy.metrics : Option.none()))
		),
		overview: Atom.family((range: TimeFrame) =>
			saved.read<ListOverview, ScopeReadFailure>(overviewAtoms(range), copy =>
				copy.range === range ? Option.some(copy.overview) : Option.none()
			)
		),
		savedSignOut: () => registry.get(saved.signOut),
		sourceLogs: (query: SourceLogQuery) =>
			shell.stream(Client.runtime, get =>
				keepValueThroughOutages(
					get,
					Stream.fromEffect(Effect.flatMap(Client, call => call('telemetry.searchLogs', query))),
					reconnectOnDrop
				)
			),
		trace: Atom.family((query: TimelineQuery) => liveAtom(shell, Client, 'telemetry.trace', query))
	}
})

export class ScopeReads extends Context.Service<ScopeReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Scope's own part of what a host mounts on: its reads.
export const layerScope = ScopeReads.layer
