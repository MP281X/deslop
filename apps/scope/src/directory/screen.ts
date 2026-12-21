import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {READING, countFormat, countOf, durationOf} from '@deslop/components/format'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {ListOverview, Search} from '#reads'
import {ScopeRoute, levelOf, sectionOf} from '#reads'

import type {History} from '#activity/contract.ts'
import {STATE_INFO, appFigures, appTitle, figuresLine, overviewAppHistories} from '#activity/shared.ts'
import type {HistoryBar} from '#activity/shared.ts'
import {metricSearch} from '#metrics/screen.ts'
import {SIDES, appSearch, logSearch, select, traceSearch} from '#operations/screen.ts'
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

// A row's line: its state word, if any, then its facts.
function lineOf(word: Option.Option<string>, facts: string) {
	return {facts, line: Array.join([...Option.toArray(word), facts], ' · '), word}
}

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
	const line = lineOf(
		route.state === 'healthy' || route.state === 'failing' ? Option.none() : Option.some(STATE_INFO[route.state].label),
		Array.join(facts, ' · ')
	)
	const figure = durationOf(route.p95)
	return {
		...line,
		app: route.app,
		appTitle: title,
		cause: route.cause,
		failedCount,
		failing,
		figure,
		label: `${route.name}, ${line.line}, p95 ${figure}`,
		name: route.name,
		tone: STATE_INFO[route.state].tone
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

// Routes the worst first, then by name, so a row never moves while its state holds.
const WORST_FIRST = [
	Order.mapInput(Order.Number, (route: RouteRow) => OPERATION_STATE_RANK[route.state]),
	Order.mapInput(Order.String, (route: RouteRow) => route.name)
] as const

export type AppRow = ReturnType<typeof appRowsOf>[number]

// Every app of the range by name, so its row never moves: its state word when it needs a look, then its runs, p95 and failures; its routes open under it, the worst first. Once the routes are read, an app's runs and failures are its routes' own, so the apps add up to the header's runs; its p95 and bars come from its slots.
export function appRowsOf(
	history: Option.Option<History>,
	overview: Option.Option<ListOverview>,
	routes: readonly RouteRow[],
	slowest: readonly RouteRow[]
) {
	const histories = Option.map(history, overviewAppHistories)
	const byApp = Array.groupBy(routes, Struct.get('app'))
	const slowIds = HashSet.fromIterable(Array.map(slowest, Struct.get('id')))
	return pipe(
		history,
		Option.match({onNone: Array.empty<History['apps'][number]>, onSome: Struct.get('apps')}),
		Array.sortWith(app => appTitle(app.name), Order.String),
		Array.map(app => {
			const status = STATE_INFO[app.state]
			const own = byApp[app.name] ?? []
			const counted = Option.isSome(overview)
				? {
						failed: Number.sumAll(Array.map(own, Struct.get('failures'))),
						runs: Number.sumAll(Array.map(own, Struct.get('runs')))
					}
				: {}
			const figures = Option.flatMap(history, found =>
				Option.map(appFigures(found, app.name), slots => ({...slots, ...counted}))
			)
			const flagged = status.tone !== 'healthy' && status.tone !== 'inactive'
			// A quiet app says so; one that ran says its figures, its state word first when it needs a look.
			const line = pipe(
				figures,
				Option.filter(found => found.runs > 0),
				Option.match({
					onNone: () => lineOf(Option.none(), status.label),
					onSome: found =>
						lineOf(
							Option.liftPredicate(status.label, () => flagged),
							figuresLine(found)
						)
				})
			)
			const latency = Option.flatMap(figures, Struct.get('p95'))
			// Pinned rows already open their runs. Count them for the app without listing them again.
			const remaining = Array.filter(own, route => !route.failing && !HashSet.has(slowIds, route.id))
			const above = own.length - remaining.length
			const pinned = above > 0 ? `${countOf(above, 'route', 'routes')} above` : undefined
			return {
				...line,
				app: app.name,
				// Its runs over the range, each slot's slowest against its usual.
				bars: pipe(
					histories,
					Option.flatMap(found => Array.findFirst(found.rows, row => row.app === app.name)),
					Option.map(Struct.get('bars')),
					Option.getOrElse(Array.empty<HistoryBar>)
				),
				expandedLine:
					Predicate.isNotUndefined(pinned) && Array.isReadonlyArrayNonEmpty(remaining)
						? `${pinned} · ${line.line}`
						: line.line,
				figure: Option.match(latency, {onNone: Function.constant('—'), onSome: durationOf}),
				id: `app:${app.name}` as const,
				label: Array.join(
					[appTitle(app.name), line.line, ...Option.toArray(Option.map(latency, value => `p95 ${durationOf(value)}`))],
					', '
				),
				name: appTitle(app.name),
				pinned,
				routeCount: own.length,
				routes: pipe(remaining, Array.sortBy(...WORST_FIRST)),
				state: app.state,
				tone: status.tone
			}
		})
	)
}

// What the Overview's search finds: the routes and the apps whose name holds the text, each in its own group.
export function foundOf(query: string, routes: readonly RouteRow[], apps: readonly AppRow[]) {
	const text = String.toLowerCase(String.trim(query))
	function holds(words: readonly string[]) {
		return Array.some(words, word => String.includes(String.toLowerCase(word), text))
	}
	return {
		apps: pipe(
			apps,
			Array.filter(app => holds([app.name, app.app])),
			Array.map(app => ({
				...app,
				expandedLine: app.line,
				pinned: app.routeCount > 0 ? `${countOf(app.routeCount, 'route', 'routes')} above` : undefined,
				routes: []
			}))
		),
		routes: pipe(
			routes,
			Array.filter(route => holds([route.name, route.app, route.appTitle])),
			Array.sortBy(...WORST_FIRST)
		)
	}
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
		// The Overview with an app's routes open under its row, or closed when they are.
		fold: (app: AppName) => ScopeRoute.print(ScopeRoute.Home({search: appSearch(search, app)})),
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
	if (!model.besideShown || levelOf(model.route.search) > 0 || sectionOf(model.route.search) !== 'overview') {
		return Option.none<Search>()
	}
	const rows = routeRowsOf(AsyncResult.value(model.overview), {saved: isSavedRead(model.overview)})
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
