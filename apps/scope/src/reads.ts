import {
	Array,
	Cause,
	Context,
	Effect,
	Equal,
	Layer,
	Option,
	Predicate,
	Schema,
	Struct,
	SchemaGetter,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {RECONNECTING, updateToRead} from '@deslop/components/format'
import {LOADING, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {
	blockingFailure,
	failedPane,
	isDeniedCause,
	isOutdated,
	liveAtom,
	needsSignInCause
} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView, isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {AppName, Runtime, TelemetryError} from '@deslop/runtime/shared/activity'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {History} from '#activity/contract.ts'
import type {DiagnosticQuery, TimelineQuery, TrendQuery} from '#telemetry/contract.ts'
import {
	Operation,
	OperationKey,
	Overview,
	RouteQuery,
	RouteRuns,
	RunBehind,
	SpanId,
	SpanLocator,
	TellingRun,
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
	return isOutdated(read.cause) ? updateToRead('Scope') : RECONNECTING
}

export function paneRead(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	return Option.match(blockingFailure(read), {
		onNone: () => (AsyncResult.isInitial(read) ? LOADING : READY),
		onSome: cause => failedPane(cause, {app: 'Scope', noun, why: readProblem(read) ?? RECONNECTING})
	})
}

export function keptNotice(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.isNone(blockingFailure(read)) ? readProblem(read) : undefined
}

// What the page stands on: one app, or every one at once.
export const EVERYTHING = 'everything'
export type Place = typeof Place.Type
export const Place = Schema.Union([Schema.Literal(EVERYTHING), AppName])

export type RouteSpan = typeof RouteSpan.Type
export const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => SpanLocator.make({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => Tuple.make(span.traceId, ':', span.spanId))
	})
)

// The window every figure, list and search reads unless the switch picks another: the last hour.
export const RANGE = '1h' satisfies TimeFrame

const fields = {
	// The app the page stands on.
	app: Schema.OptionFromOptionalKey(AppName),
	// Every app at once, rather than the one that needs a look.
	everything: Schema.OptionFromOptionalKey(Schema.Literal('1')),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	// The window the figures, lists and searches read; none is the last hour.
	range: Schema.OptionFromOptionalKey(Range),
	side: Schema.OptionFromOptionalKey(Runtime),
	span: Schema.OptionFromOptionalKey(RouteSpan),
	trace: Schema.OptionFromOptionalKey(TraceId)
}

export const ScopeRoute = Route.union({
	Home: Route.make('/', {search: fields}),
	NotFound: Route.make('/*', {search: fields})
})

export type ScopeRoute = typeof ScopeRoute.Type
export type Search = ScopeRoute['search']

// The window the URL reads.
export function rangeOf(search: Search): Range {
	return Option.getOrElse(search.range, () => RANGE)
}

export function canvasSearch(range: Search['range'] = Option.none()): Search {
	return {
		app: Option.none(),
		everything: Option.none(),
		operation: Option.none(),
		range,
		side: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

export function deployPath(app: AppName) {
	return `/?app=${encodeURIComponent(`user:deslop-${app}.service`)}`
}

// How deep the URL goes: nothing, then an app or every one, then a route or a run of it.
export function levelOf(search: Search) {
	if (Option.isSome(search.operation) || Option.isSome(search.trace)) return 2
	return Option.isSome(search.app) || Option.isSome(search.everything) ? 1 : 0
}

// The route the URL opens, from the page's overview; a route without a side matches its name on any side, as a notification's link names it.
export function openedRoute(overview: Option.Option<Overview>, search: Search) {
	return Option.gen(function* () {
		const app = yield* Array.findFirst((yield* overview).apps, item => Option.contains(search.app, item.name))
		return {
			app: app.name,
			operation: yield* Array.findFirst(
				app.operations,
				item =>
					Option.contains(search.operation, item.name) &&
					Option.getOrElse(search.side, () => item.runtime) === item.runtime
			)
		}
	})
}

// The route the URL names, once its side is known: from the overview, else from the URL.
export function routeKeyOf(overview: Option.Option<Overview>, search: Search) {
	return Option.map(
		Option.all({
			app: search.app,
			name: search.operation,
			runtime: pipe(
				openedRoute(overview, search),
				Option.map(found => found.operation.runtime),
				Option.orElse(() => search.side)
			)
		}),
		OperationKey.of
	)
}

// What the runs of the route the URL names are read by.
export function routeQueryOf(overview: Option.Option<Overview>, search: Search) {
	return Option.map(routeKeyOf(overview, search), key =>
		RouteQuery.make({...Struct.pick(key, ['app', 'name', 'runtime']), range: rangeOf(search)})
	)
}

// What the device keeps for the next launch, all of one range: the routes, every app's chart, and the one route's runs last read. No logs, spans, failure messages or trace labels.
export class SavedScope extends Schema.Class<SavedScope, {readonly brand: unique symbol}>('scope/SavedScope')({
	// Every app over the range, in 60 slots.
	history: Schema.OptionFromOptionalKey(History),
	overview: Overview,
	range: TimeFrame,
	route: Schema.OptionFromOptionalKey(Schema.Struct({key: OperationKey, runs: RouteRuns}))
}) {
	// The live reads of the route, each read the route doesn't watch kept from the copy before when it is of the same range.
	static keep(
		current: {
			readonly history: Option.Option<History>
			readonly overview: Overview
			readonly range: TimeFrame
			readonly route: SavedScope['route']
		},
		previous: Option.Option<SavedScope>
	) {
		const kept = Option.filter(previous, copy => copy.range === current.range)
		return SavedScope.make({
			history: Option.orElse(current.history, () => Option.flatMap(kept, Struct.get('history'))),
			overview: Overview.make({
				apps: Array.map(
					current.overview.apps,
					Struct.evolve({
						operations: Array.map(operation =>
							Operation.make(
								Struct.assign(operation, {
									telling: TellingRun.make(
										Struct.assign(operation.telling, {
											// The failure without its message.
											failure: Option.map(operation.telling.failure, found => ({
												error: Option.none(),
												span: found.span
											}))
										})
									)
								})
							)
						)
					})
				)
			}),
			range: current.range,
			route: Option.orElse(current.route, () => Option.flatMap(kept, Struct.get('route')))
		})
	}

	// The runs of the route a query names, when the copy is of its range.
	static routeOf(copy: SavedScope, query: RouteQuery) {
		return pipe(
			copy.route,
			Option.filter(route => copy.range === query.range && Equal.equals(route.key, OperationKey.of(query))),
			Option.map(Struct.get('runs'))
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
	const routeAtoms = Atom.family((query: RouteQuery) => liveAtom(shell, Client, 'telemetry.route', query))
	const saved = yield* deviceView(shell, SavedScope, ScopeRoute, (read, route, previous) => {
		if (!ScopeRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route.search)
		const overview = Option.getOrUndefined(read(overviewAtoms(range)))
		if (Predicate.isUndefined(overview)) return Option.none()
		const opening = routeQueryOf(Option.some(overview), route.search)
		return Option.some(
			SavedScope.keep(
				{
					history: read(historyAtoms(range)),
					overview,
					range,
					route: Option.all({
						key: Option.map(opening, OperationKey.of),
						runs: Option.flatMap(opening, query => read(routeAtoms(query)))
					})
				},
				previous
			)
		)
	})
	return {
		account: shell.account,
		// The run behind a chart's bar, asked once at the tap.
		behind: Effect.fnUntraced(function* (bar: RunBehind) {
			return yield* Context.get(yield* shell.writeContext(Client.runtime), Client)('telemetry.behind', bar)
		}),
		diagnostic: Atom.family((query: DiagnosticQuery) => liveAtom(shell, Client, 'telemetry.diagnostic', query)),
		// Every app over a range as it moves on.
		history: Atom.family((range: TimeFrame) =>
			saved.read(historyAtoms(range), copy => (copy.range === range ? copy.history : Option.none()))
		),
		overview: Atom.family((range: TimeFrame) =>
			saved.read(overviewAtoms(range), copy => (copy.range === range ? Option.some(copy.overview) : Option.none()))
		),
		// The runs of one route over a range.
		route: Atom.family((query: RouteQuery) => saved.read(routeAtoms(query), copy => SavedScope.routeOf(copy, query))),
		savedSignOut: () => registry.get(saved.signOut),
		trace: Atom.family((query: TimelineQuery) => liveAtom(shell, Client, 'telemetry.trace', query)),
		trends: Atom.family((query: TrendQuery) => liveAtom(shell, Client, 'telemetry.trends', query))
	}
})

export class ScopeReads extends Context.Service<ScopeReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Asks which run stands behind a chart's bar; one that cannot be asked, such as offline, opens nothing.
export class FindRun extends Command.Service<FindRun>()('Scope/FindRun', {
	args: {bar: RunBehind},
	success: Schema.Option(TraceId)
}) {
	static readonly layer = this.toLayer(
		Effect.map(ScopeReads, reads => request => Effect.map(Effect.option(reads.behind(request.bar)), Option.flatten))
	)
}

// Scope's own part of what a host mounts on: its reads and what it asks once.
export const layerScope = Layer.provideMerge(FindRun.layer, ScopeReads.layer)
