import {Array, DateTime, Duration, Function, Option, Order, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {READING, countFormat, countOf, durationOf} from '@deslop/components/format'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {ListOverview, Search} from '#reads'
import {ScopeRoute, levelOf, appOf} from '#reads'

import {STATE_INFO, appTitle} from '#activity/shared.ts'
import {metricSearch} from '#metrics/screen.ts'
import {SIDES, logSearch, select, traceSearch} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {OperationsAnswer} from '#search/contract.ts'
import {
	OperationKey,
	type AppName,
	type OperationState,
	type Runtime,
	type SpanId,
	type TraceId
} from '#telemetry/contract.ts'
import {causeOf} from '#telemetry/screen.ts'
import {OPERATION_STATE_RANK} from '#telemetry/shared.ts'

// How many of the slowest routes the Overview lists after what needs a look.
export const SLOWEST = 3

export type Operation = ListOverview['apps'][number]['operations'][number]

// The run a route's row opens: its newest failed run while it fails, else its slowest.
function tellingOf(operation: Operation) {
	const slowest = Array.reduce(operation.traces, Option.none<Operation['traces'][number]>(), (found, trace) =>
		Option.exists(found, kept => Duration.isGreaterThanOrEqualTo(kept.duration, trace.duration))
			? found
			: Option.some(trace)
	)
	if (operation.state === 'slow' || operation.state === 'healthy') return slowest
	return pipe(
		operation.traces,
		Array.reduce(Option.none<Operation['traces'][number]>(), (newest, trace) =>
			Option.isNone(trace.failure) ||
			Option.exists(newest, kept => DateTime.isGreaterThanOrEqualTo(kept.start, trace.start))
				? newest
				: Option.some(trace)
		),
		Option.orElse(() => slowest)
	)
}

// What a route's line and figure are made of, from the page's overview or list_operations' answer alike.
export type RouteFigures = {
	readonly app: AppName
	readonly cause: Option.Option<string>
	readonly failures: number
	readonly name: string
	readonly p95: Duration.Duration
	readonly runs: number
	readonly state: OperationState
	readonly usual: Option.Option<Duration.Duration>
}

// A route's face, one anatomy on every surface and in the MCP view: its name, its state word when it needs a look, apart so a surface can set it in the state's ink, then its app and the figures that say why, and its p95.
export function routeFace(route: RouteFigures) {
	const title = appTitle(route.app)
	const runs = countOf(route.runs, 'run', 'runs')
	const failing = route.state !== 'healthy' && route.state !== 'slow'
	const failedCount = `${countFormat.format(route.failures)}/${countFormat.format(route.runs)} failed`
	const facts = failing
		? [failedCount, title, ...Option.toArray(route.cause)]
		: [title, ...Option.toArray(Option.map(route.usual, usual => `usually ${durationOf(usual)}`)), runs]
	const word =
		route.state === 'healthy' || route.state === 'failing' ? Option.none() : Option.some(STATE_INFO[route.state].label)
	const line = Array.join([...Option.toArray(word), ...facts], ' · ')
	const figure = durationOf(route.p95)
	return {
		app: route.app,
		appTitle: title,
		cause: route.cause,
		failedCount,
		failing,
		figure,
		label: `${route.name}, ${line}, p95 ${figure}`,
		line,
		name: route.name,
		tone: STATE_INFO[route.state].tone,
		word
	}
}

export type RouteFace = ReturnType<typeof routeFace> & {readonly id: string}

// The same name from two sides of an app says which it is.
function sidedName(name: string, runtime: Runtime, twins: number) {
	return twins > 1 && String.isNonEmpty(SIDES[runtime]) ? `${name} · ${SIDES[runtime]}` : name
}

export type RouteRow = ReturnType<typeof routeRowsOf>[number]

// Every route of the range as one row: its face, and the run it opens. A saved copy keeps no failure messages, so its failing routes say READING where the cause will land; a live read without one says none.
export function routeRowsOf(overview: Option.Option<ListOverview>, read: {readonly saved: boolean}) {
	return pipe(
		overview,
		Option.match({onNone: Array.empty<ListOverview['apps'][number]>, onSome: Struct.get('apps')}),
		Array.flatMap(app => {
			const names = Array.groupBy(app.operations, Struct.get('name'))
			// A route kept without a run, as a saved copy can hold one, has nothing to open and is left out.
			return Array.flatMap(app.operations, operation => {
				// While the list is the saved copy, a failing route says its cause is on its way rather than nothing.
				const reading =
					read.saved && operation.state !== 'healthy' && operation.state !== 'slow'
						? Option.some(READING)
						: Option.none<string>()
				return Option.toArray(
					Option.map(tellingOf(operation), telling => {
						const key = OperationKey.make({app: app.name, name: operation.name, runtime: operation.runtime})
						return {
							...routeFace({
								app: app.name,
								cause: Option.firstSomeOf([Option.map(telling.failure, causeOf), reading]),
								failures: operation.failures,
								name: sidedName(operation.name, operation.runtime, names[operation.name]?.length ?? 0),
								p95: operation.p95Ms,
								runs: operation.count,
								state: operation.state,
								usual: operation.usualMs
							}),
							failures: operation.failures,
							id: `route:${OperationKey.id(key)}` as const,
							key,
							p95: operation.p95Ms,
							// The run its row opens, with the span to open in it.
							run: telling.id,
							runs: operation.count,
							runsInRange: operation.traces,
							state: operation.state,
							// When it last failed, which orders what needs a look.
							when: telling.start
						}
					})
				)
			})
		})
	)
}

// list_operations' answer as the Overview's route rows, in the order the model read them.
export function operationFacesOf(answer: {readonly apps: OperationsAnswer['apps']}) {
	return Array.flatMap(answer.apps, app => {
		const names = Array.groupBy(app.operations, Struct.get('name'))
		return Array.map(app.operations, operation => {
			const runtime = Option.getOrElse(operation.side, Function.constant('unknown' as const))
			return {
				...routeFace({
					app: app.app,
					cause: Option.map(operation.failure, causeOf),
					failures: Option.getOrElse(operation.failedTraces, Function.constant(0)),
					name: sidedName(operation.name, runtime, names[operation.name]?.length ?? 0),
					p95: operation.p95Ms,
					runs: operation.runs,
					state: operation.state,
					usual: operation.usualMs
				}),
				id: `route:${OperationKey.id(OperationKey.make({app: app.app, name: operation.name, runtime}))}`
			}
		})
	})
}

// What needs a look, the worst first and then the newest.
export function lookOf(rows: readonly RouteRow[]) {
	return pipe(
		rows,
		Array.filter(Struct.get('failing')),
		Array.sortBy(
			Order.mapInput(Order.Number, (row: RouteRow) => OPERATION_STATE_RANK[row.state]),
			Order.mapInput(Order.flip(DateTime.Order), (row: RouteRow) => row.when)
		)
	)
}

// The slowest routes that need no look, by p95, so "any slow routes?" has an answer even when everything is ok.
export function slowestOf(rows: readonly RouteRow[]) {
	return pipe(
		rows,
		Array.filter(row => !row.failing && row.runs > 0),
		Array.sortWith(row => Duration.toMillis(row.p95), Order.flip(Order.Number)),
		Array.take(SLOWEST)
	)
}

// The list and the automatic selection use exactly the same candidates.
export function canvasRoutes(model: {readonly overview: Model['overview']; readonly route: ScopeRoute}) {
	const search = model.route.search
	const app = appOf(search)

	return Array.filter(
		routeRowsOf(AsyncResult.value(model.overview), {saved: isSavedRead(model.overview)}),
		row => (Option.isNone(app) || Option.contains(app, row.app)) && (Option.isNone(search.failures) || row.failures > 0)
	)
}

// The route the URL opens, with its figures, as its runs' header says it: its state word when it needs a look, its app and side, its p95 against its usual, and its runs.
export function routeHeading(row: RouteRow, operation: Operation) {
	const usual = Option.map(operation.usualMs, usualMs => `usually ${durationOf(usualMs)}`)
	return {
		line: Array.join(
			[
				...(row.state === 'healthy' ? [] : [STATE_INFO[row.state].label]),
				pipe([row.appTitle, SIDES[operation.runtime]], Array.filter(String.isNonEmpty), Array.join(' · ')),
				`p95 ${row.figure}`,
				...Option.toArray(usual),
				countOf(operation.count, 'run', 'runs'),
				...(operation.failures > 0 ? [`${countFormat.format(operation.failures)} failed`] : [])
			],
			' · '
		),
		title: row.name
	}
}

// The URLs the web's rows link to: a route's telling run, a route's runs, the trace or span a log was written in, a run of the route open, and a metric.
export function linksOf(search: Search) {
	return {
		log: (trace: TraceId, span: Option.Option<SpanId>) =>
			ScopeRoute.print(ScopeRoute.Home({search: logSearch(search, {span, trace})})),
		metric: (metric: {readonly app: AppName; readonly name: string}) =>
			ScopeRoute.print(ScopeRoute.Home({search: metricSearch(search, metric)})),
		route: (row: RouteRow) =>
			ScopeRoute.print(
				ScopeRoute.Home({
					search: select(search, {operation: row.key, spanId: Option.none(), traceId: Option.some(row.run)})
				})
			),
		run: (id: TraceId) => ScopeRoute.print(ScopeRoute.Home({search: traceSearch(search, id)}))
	}
}

// The first failure or, on a healthy overview, the slowest route, while the Overview stands beside an empty detail.
export function defaultSearch(model: {
	readonly besideShown: boolean
	readonly overview: Model['overview']
	readonly route: ScopeRoute
	readonly trace?: Model['trace']
}) {
	if (!model.besideShown || levelOf(model.route.search) > 0) {
		return Option.none<Search>()
	}
	const rows = canvasRoutes(model)
	const slowest = slowestOf(rows)
	// Keep an inspected healthy run while it is still listed, even as the p95 order changes.
	const current = Option.getOrUndefined(model.trace ?? Option.none())
	const retained = Predicate.isUndefined(current)
		? Option.none()
		: pipe(
				slowest,
				Array.findFirst(row => Array.some(row.runsInRange, run => run.id === current.id)),
				Option.map(row => ({key: row.key, run: current.id}))
			)
	return Option.map(Option.firstSomeOf([Array.head(lookOf(rows)), retained, Array.head(slowest)]), row =>
		select(model.route.search, {operation: row.key, spanId: Option.none(), traceId: Option.some(row.run)})
	)
}

// The URL the detail shows: the URL's own, or beside an Overview with nothing chosen, the first route that needs a look at its telling run, so the open Duo and a wide window answer before a tap.
export function shownSearch(model: Model): Search {
	return Option.getOrElse(defaultSearch(model), () => model.route.search)
}
