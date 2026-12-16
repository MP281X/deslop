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

import {Hour, Incident, Incidents} from '#activity/contract.ts'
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
export function readProblem(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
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
	return `Reconnecting to ${noun}…`
}

export function paneRead(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	if (Option.isSome(blockingFailure(read))) {
		return PaneRead.Failed({message: readProblem(read, noun) ?? 'Reconnecting…', retry: false})
	}
	return AsyncResult.isInitial(read) ? LOADING : READY
}

export function keptNotice(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	return Option.isNone(blockingFailure(read)) ? readProblem(read, noun) : undefined
}

export type ToolView = typeof ToolView.Type
export const ToolView = Schema.Literals(['metrics', 'logs'])

export type Action = typeof Action.Type
// What Scope's toolbar and Back name: Back from a detail, the metrics or the logs.
export const Action = Schema.Union([Schema.Literal('dismissed'), Schema.TemplateLiteralParser(['toggle:', ToolView])])

export type RouteSpan = typeof RouteSpan.Type
export const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => SpanLocator.make({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => Tuple.make(span.traceId, ':', span.spanId))
	})
)

const fields = {
	all: Schema.OptionFromOptionalKey(Schema.Literal('1')),
	// The incident whose hour the home replays, the list staying where it is.
	incident: Schema.OptionFromOptionalKey(TraceId),
	metric: Schema.OptionFromOptionalKey(Schema.String),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	pane: Schema.OptionFromOptionalKey(Schema.Literals(['Overview', 'Operations', 'Traces', 'Trace', 'Span'])),
	range: Schema.OptionFromOptionalKey(TimeFrame),
	side: Schema.OptionFromOptionalKey(Runtime),
	source: Schema.OptionFromOptionalKey(AppName),
	span: Schema.OptionFromOptionalKey(RouteSpan),
	trace: Schema.OptionFromOptionalKey(TraceId),
	// What the list shows besides the operations: the metrics or the log search, whose text stays out of the URL.
	view: Schema.OptionFromOptionalKey(ToolView)
}

export const ScopeRoute = Route.union({
	Home: Route.make('/', {search: fields}),
	NotFound: Route.make('/*', {search: fields})
})

export type ScopeRoute = typeof ScopeRoute.Type
export type Search = ScopeRoute['search']

export function rangeOf(search: Search) {
	return Option.getOrElse(search.range, Function.constant('1h' as const))
}

// What the list shows: the URL's view, or the metrics beside a metric a link opened without one.
export function viewOf(search: Search) {
	return Option.getOrElse(search.view, () =>
		Option.isSome(search.metric) ? ('metrics' as const) : ('operations' as const)
	)
}

// The URL a choice of view produces: the list pane and the chosen operation are the operations', so another view drops them and opens with nothing beside it.
export function viewSearch(search: Search, view: ReturnType<typeof viewOf>): Search {
	if (view === 'operations') return {...search, metric: Option.none(), view: Option.none()}
	return {
		...search,
		metric: view === 'metrics' ? search.metric : Option.none(),
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none(),
		view: Option.some(view)
	}
}

// Pressing the active tool returns to Runs. The other tool opens its own view.
export function toggleView(search: Search, tool: ToolView) {
	return viewSearch(search, viewOf(search) === tool ? 'operations' : tool)
}

// Whether the URL shows the All apps timeline overview (at root or explicitly opened on folded screens).
export function overviewPageOf(search: Search) {
	if (Option.isSome(search.metric) || Option.isSome(search.operation) || Option.isSome(search.trace)) return false
	return viewOf(search) === 'operations' && (Option.isNone(search.source) || Option.isSome(search.all))
}

// Whether the URL opens an app's operations beside the sidebar, as Deploy's Traces link names one.
export function appPageOf(search: Search) {
	if (Option.isSome(search.metric) || Option.isSome(search.operation) || Option.isSome(search.trace)) return false
	return viewOf(search) === 'operations' && Option.isSome(search.source) && Option.isNone(search.all)
}

// How deep the URL goes: the root, then All apps overview, an app's operations, a metric, an operation's traces or a trace, then a span.
export function levelOf(search: Search) {
	if (Option.isSome(search.span) || (Option.isSome(search.trace) && Option.isSome(search.operation))) return 2
	if (
		appPageOf(search) ||
		Option.isSome(search.metric) ||
		Option.exists(search.pane, pane => pane !== 'Operations') ||
		Option.isSome(search.operation) ||
		Option.isSome(search.trace)
	) {
		return 1
	}
	return 0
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

// The app a plain open lands on: the one whose newest failed trace is newest, else the first tab.
export function openingApp(overview: ListOverview) {
	return pipe(
		Array.flatMap(overview.apps, app =>
			Array.flatMap(app.operations, operation =>
				Array.flatMap(operation.traces, trace => {
					if (Option.isNone(trace.failure)) return []
					return [{app: app.name, start: trace.start}]
				})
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
		Option.map(Struct.get('app')),
		Option.orElse(() => Option.map(Array.head(overview.apps), Struct.get('name')))
	)
}

// The order an operation's rows are kept in: failures first, then the newest.
const recentFirst = pipe(
	Order.flip(Order.Boolean),
	Order.mapInput((trace: OperationTrace) => Option.isSome(trace.failure)),
	Order.combine(Order.mapInput(Order.flip(DateTime.Order), (trace: OperationTrace) => trace.start))
)

// What the device keeps for the next launch, all of one range: the operations with a few safe trace rows, the runs, and the metrics and one metric's chart once read. No logs, spans, failure messages or trace labels.
export class SavedScope extends Schema.Class<SavedScope, {readonly brand: unique symbol}>('scope/SavedScope')({
	// The last hour and the incidents, without what a failure said.
	hour: Schema.OptionFromOptionalKey(Hour),
	incidents: Schema.OptionFromOptionalKey(Incidents),
	metric: Schema.OptionFromOptionalKey(MetricDetail),
	metrics: Schema.OptionFromOptionalKey(MetricList),
	overview: ListOverview,
	range: TimeFrame
}) {
	// The live reads of the route, each read the route doesn't watch kept from the copy before when it is of the same range.
	static keep(
		current: {
			readonly hour: Option.Option<Hour>
			readonly incidents: Option.Option<Incidents>
			readonly metric: Option.Option<MetricDetail>
			readonly metrics: Option.Option<MetricList>
			readonly overview: ListOverview
			readonly range: TimeFrame
		},
		previous: Option.Option<SavedScope>
	) {
		const kept = Option.filter(previous, copy => copy.range === current.range)
		return SavedScope.make({
			hour: Option.orElse(current.hour, () => Option.flatMap(previous, Struct.get('hour'))),
			incidents: pipe(
				current.incidents,
				Option.map(read =>
					Incidents.make({
						incidents: Array.map(read.incidents, incident =>
							Incident.make(Struct.assign(incident, {error: Option.none()}))
						)
					})
				),
				Option.orElse(() => Option.flatMap(previous, Struct.get('incidents')))
			),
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
												...Struct.pick(trace, ['duration', 'id', 'start']),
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

	const hourAtom = liveAtom(shell, Client, 'activity.hour', {first: Option.none()})
	const incidentsAtom = liveAtom(shell, Client, 'activity.incidents')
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
					hour: read(hourAtom),
					incidents: read(incidentsAtom),
					metric: Predicate.isUndefined(metric)
						? Option.none()
						: read(metricAtoms(MetricQuery.make({...metric, range}))),
					metrics: viewOf(route.search) === 'metrics' ? read(metricsAtoms(range)) : Option.none(),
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
		// The last hour, or a past one from its first minute, which no copy holds.
		hour: Atom.family((first: Option.Option<number>) =>
			Option.isNone(first) ? saved.read(hourAtom, copy => copy.hour) : liveAtom(shell, Client, 'activity.hour', {first})
		),
		incidents: saved.read(incidentsAtom, copy => copy.incidents),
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
