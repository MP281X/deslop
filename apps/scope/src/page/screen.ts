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
	Record,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SERVICE_NAMES} from '@deslop/components/apps'
import {HEADROOM, bars} from '@deslop/components/board'
import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, durationOf} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import type {Tone} from '@deslop/components/tokens'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AppName} from '@deslop/runtime/shared/activity'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {EVERYTHING, RANGE, canvasSearch, paneRead, rangeOf, readProblem, routeKeyOf, routeQueryOf} from '#reads'
import type {Place, Search} from '#reads'

import {SLOTS, type History} from '#activity/contract.ts'
import {lookOf, routeRowsOf, slowestOf} from '#directory/screen.ts'
import type {RouteRow} from '#directory/screen.ts'
import {select, standsIn, tracedOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import {OperationKey, RunBehind, SpanLocator, TraceRead, appName, sideOf} from '#telemetry/contract.ts'
import type {RouteRuns, RouteTrend} from '#telemetry/contract.ts'
import {outcomeOf, timelineOf} from '#traces/screen.ts'
import type {TimelineRow} from '#traces/screen.ts'

// How many steps of a run stand on the page before the rest wait behind one row.
const STEPS_SHOWN = 8

const APPS = Array.map(SERVICE_NAMES, name => AppName.make(name))

// The row that shows the rest of them.
export const ALL_STEPS = 'steps:all'

// The routes of one list, the ones that need a look first and then the slowest.
export function routesOf(rows: readonly RouteRow[]) {
	return [
		...lookOf(rows),
		...pipe(
			rows,
			Array.filter(row => !row.failing),
			Array.sortWith(Struct.get('p95'), Order.flip(Duration.Order))
		)
	]
}

// Why a route fails: its cause, or how much of it failed where a run left none.
export function failureOf(row: RouteRow) {
	return Option.getOrElse(
		row.cause,
		() => `${countFormat.format(row.failures)} of ${countOf(row.runs, 'run', 'runs')} failed`
	)
}

function rowsAt(rows: readonly RouteRow[], place: Place) {
	return place === EVERYTHING ? rows : Array.filter(rows, row => row.app === place)
}

export type Latency = {readonly at: number; readonly failed: boolean; readonly ms: number}

// How long the slowest route took in each slot of the range, and whether any run failed in it.
export function latencyOf(history: Option.Option<History>, place: Place): readonly Latency[] {
	return Option.match(history, {
		onNone: Array.empty<Latency>,
		onSome: found =>
			pipe(
				found.apps,
				Array.filter(app => place === EVERYTHING || app.name === place),
				Array.flatMap(Struct.get('slots')),
				Array.map(slot => ({
					at: slot.at - found.first,
					failed: slot.failures > 0,
					ms: Duration.toMillis(slot.durationMs)
				})),
				Array.filter(slot => slot.at >= 0 && slot.at < SLOTS),
				Array.groupBy(slot => `${slot.at}`),
				Record.values,
				Array.map(group => ({
					at: group[0].at,
					failed: Array.some(group, Struct.get('failed')),
					ms: Array.reduce(group, 0, (most, slot) => Number.max(most, slot.ms))
				}))
			)
	})
}

export function routeLatency(runs: RouteRuns): readonly Latency[] {
	return pipe(
		runs.slots,
		Array.map(slot => ({at: slot.at - runs.first, failed: slot.failed, ms: Duration.toMillis(slot.durationMs)})),
		Array.filter(slot => slot.at >= 0 && slot.at < SLOTS)
	)
}

function peakOf(latency: readonly Latency[]) {
	return Array.reduce(latency, 1, (most, slot) => Number.max(most, slot.ms))
}

// The page's chart: a bar per slot, one that saw a failure in the state's ink.
export function latencyBars(latency: readonly Latency[], palette: {readonly failed: string; readonly quiet: string}) {
	const scale = peakOf(latency) * HEADROOM
	return Array.flatMap(latency, slot =>
		bars(slot.at, [{color: slot.failed ? palette.failed : palette.quiet, value: slot.ms}], scale)
	)
}

// An app's row draws the same slots small: each a fraction of the tallest, and which of them saw a failure.
export function latencyPoints(latency: readonly Latency[]) {
	const peak = peakOf(latency)
	const byAt = Record.fromIterableBy(latency, slot => `${slot.at}`)
	return {
		points: Array.makeBy(SLOTS, at =>
			pipe(byAt, Record.get(`${at}`), Option.match({onNone: Function.constant(0), onSome: slot => slot.ms / peak}))
		),
		toned: pipe(latency, Array.filter(Struct.get('failed')), Array.map(Struct.get('at')))
	}
}

export type AppFace = ReturnType<typeof appFaces>[number]

// The apps as the list and the sidebar stand: the ones that need a look in the order they need it, so the first is the one the page opens on, and the rest where they always are.
export function appOrder(rows: readonly RouteRow[]) {
	return Array.dedupe([...Array.map(lookOf(rows), Struct.get('app')), ...APPS])
}

// Every app as the page's list and the sidebar name it.
export function appFaces(page: {
	readonly history: Option.Option<History>
	// Whether the range's figures are still on their way, so no app is said to be quiet yet.
	readonly loading: boolean
	readonly order: readonly AppName[]
	readonly rows: readonly RouteRow[]
}) {
	return Array.map(Array.isReadonlyArrayEmpty(page.order) ? APPS : page.order, app => {
		const routes = rowsAt(page.rows, app)
		const worst = Array.head(lookOf(routes))
		const runs = Number.sumAll(Array.map(routes, Struct.get('runs')))
		return {
			app,
			bars: latencyOf(page.history, app),
			// Without one, the route that fails: its own count beside the app's would read as two answers.
			cause: Option.map(worst, row => Option.getOrElse(row.cause, () => `${row.key.name} failed`)),
			failures: Number.sumAll(Array.map(routes, Struct.get('failures'))),
			quiet: runs === 0 && !page.loading,
			runs,
			title: appTitle(app),
			tone: Option.map(worst, Struct.get('tone'))
		}
	})
}

// The app the page opens on: the one that needs a look the most, else the one with the slowest route, else the first.
export function appToOpen(rows: readonly RouteRow[]) {
	return pipe(
		lookOf(rows),
		Array.head,
		Option.orElse(() => Array.head(slowestOf(rows))),
		Option.match({onNone: () => APPS[0], onSome: Struct.get('app')})
	)
}

// Where the page stands: what the URL names, else the app of the run it opens, else the app that needs a look.
export function placeOf(
	search: Search,
	known: {readonly home: Option.Option<AppName>; readonly run: Option.Option<AppName>}
): Option.Option<Place> {
	if (Option.isSome(search.everything)) return Option.some(EVERYTHING)
	return Option.firstSomeOf([search.app, Option.filter(known.run, () => Option.isSome(search.trace)), known.home])
}

// The URL of a place, with nothing chosen on it.
export function placeSearch(place: Place, range: Search['range']): Search {
	return {
		...canvasSearch(range),
		app: Option.filter(Option.some(place), (app): app is AppName => app !== EVERYTHING),
		everything: pipe(
			Option.some(place),
			Option.filter(app => app === EVERYTHING),
			Option.as('1')
		)
	}
}

// The route whose run the page shows with none chosen: one that needs a look, else the slowest. The one shown stays while nothing worse comes up, so the page does not jump under the reader.
export function routeToShow(rows: readonly RouteRow[], shown: Option.Option<OperationKey>) {
	const look = lookOf(rows)
	const candidates = Option.match(Array.head(look), {
		onNone: () => slowestOf(rows),
		onSome: found => Array.filter(look, row => row.state === found.state)
	})
	return pipe(
		shown,
		Option.flatMap(key => Array.findFirst(candidates, row => OperationKey.id(row.key) === OperationKey.id(key))),
		Option.orElse(() => Array.head(candidates))
	)
}

// Whether the URL names a route with its app. Its name alone, as in an older link, chooses nothing.
function isRouteChosen(search: Search) {
	return Option.isSome(search.app) && Option.isSome(search.operation)
}

// The URL of the run the page shows: the URL's own, else the telling run of the route it names or of the one that needs a look. Every app at once shows a run only when one is chosen.
export function runSearch(
	search: Search,
	page: {readonly place: Place; readonly rows: readonly RouteRow[]; readonly shown: Option.Option<OperationKey>}
): Search {
	if (Option.isSome(search.trace)) return search
	const rows = rowsAt(page.rows, page.place)
	return pipe(
		search.operation,
		Option.flatMap(name =>
			Array.findFirst(
				rows,
				row => row.key.name === name && !Option.exists(search.side, side => side !== row.key.runtime)
			)
		),
		Option.orElse(() =>
			page.place === EVERYTHING || isRouteChosen(search) ? Option.none() : routeToShow(rows, page.shown)
		),
		Option.match({
			onNone: () => search,
			onSome: row => select(search, {operation: row.key, spanId: Option.none(), traceId: Option.some(row.run)})
		})
	)
}

// What the page says of a route under the app's name: why it fails, how far it is over its usual, or that all is well.
function routeLine(row: RouteRow) {
	if (row.failing) return failureOf(row)
	if (row.state === 'slow') return `Slower than usual, p95 ${row.figure}`
	return `${countOf(row.runs, 'run', 'runs')}, none failed`
}

function everythingLine(rows: readonly RouteRow[]) {
	const runs = Number.sumAll(Array.map(rows, Struct.get('runs')))
	const failures = Number.sumAll(Array.map(rows, Struct.get('failures')))
	if (failures === 0) return `${countOf(runs, 'run', 'runs')}, none failed`
	return `${countFormat.format(failures)} of ${countOf(runs, 'run', 'runs')} failed`
}

// The ink of what failed: as bad as the state of the route it is on, where that is known.
function failedTone(route: Option.Option<RouteRow>) {
	return pipe(
		route,
		Option.filter(Struct.get('failing')),
		Option.match({onNone: Function.constant('error' as const), onSome: Struct.get('tone')})
	)
}

// What leads the page: the place's name, and under it what is the matter there.
export function leadOf(page: {
	readonly chosen: Option.Option<{readonly failed: Option.Option<unknown>; readonly line: string}>
	// Whether the URL names the route.
	readonly picked: boolean
	readonly place: Place
	readonly route: Option.Option<RouteRow>
	readonly rows: readonly RouteRow[]
}) {
	const title = page.place === EVERYTHING ? 'Everything' : appTitle(page.place)
	return Option.match(page.chosen, {
		onNone: () =>
			// A route shown only because it is the slowest of a healthy app speaks for itself, not for the app.
			pipe(
				page.route,
				Option.filter(row => page.picked || row.state !== 'healthy'),
				Option.match({
					onNone: () => ({
						line: everythingLine(rowsAt(page.rows, page.place)),
						route: Option.none<string>(),
						title,
						tone: Option.none<Tone>()
					}),
					onSome: row => ({
						line: routeLine(row),
						route: Option.some(row.name),
						title,
						tone: Option.liftPredicate<Tone>(row.tone, () => row.state !== 'healthy')
					})
				})
			),
		onSome: run => ({
			line: run.line,
			route: Option.map(page.route, Struct.get('name')),
			title,
			tone: Option.as(run.failed, failedTone(page.route))
		})
	})
}

// The steps of a run that explain it: the ones asked for, where it broke with what led there, then the longest, in the order they ran.
export function stepsOf(
	rows: readonly TimelineRow[],
	options: {
		readonly all: boolean
		// The steps that always show: the run's own first, the one that failed it and the one a link names.
		readonly kept: readonly SpanLocator[]
		// How many the server left out of a run too long to send whole.
		readonly omitted: number
	}
) {
	if (options.all || rows.length + options.omitted <= Number.increment(STEPS_SHOWN)) {
		return {hidden: 0, omitted: options.omitted, rows}
	}
	const byId = Record.fromIterableBy(rows, Struct.get('id'))
	const kept = [
		...Array.take(rows, 1),
		...Array.getSomes(Array.map(options.kept, step => Record.get(byId, SpanLocator.key(step)))),
		...pipe(
			rows,
			Array.filter(row => row.state === 'failed'),
			Array.take(2)
		)
	]
	const shown = pipe(
		[
			...kept,
			// What led to each, the nearest first: a deep one shows what it ran in before what started it all.
			...Array.flatMap(kept, step =>
				Array.unfold(step.span, span =>
					pipe(
						span.parent,
						Option.flatMap(parent => Record.get(byId, SpanLocator.key(parent))),
						Option.map(parent => Tuple.make(parent, parent.span))
					)
				)
			),
			...Array.sortWith(rows, row => row.span.durationMs, Order.flip(Duration.Order))
		],
		Array.map(Struct.get('id')),
		Array.dedupe,
		Array.take(STEPS_SHOWN),
		HashSet.fromIterable
	)
	return {
		hidden: rows.length - HashSet.size(shown) + options.omitted,
		omitted: 0,
		rows: Array.filter(rows, row => HashSet.has(shown, row.id))
	}
}

// The slot of a run on a chart, which marks its bar.
export function slotOf(start: DateTime.Utc, axis: {readonly first: number; readonly slot: number}) {
	return Option.liftPredicate(
		Math.floor(DateTime.toEpochMillis(start) / axis.slot) - axis.first,
		at => at >= 0 && at < SLOTS
	)
}

export function placeId(place: Place) {
	return place === EVERYTHING ? EVERYTHING : `app:${place}`
}

// What a row's or a sidebar stop's id opens.
export function placeOfId(id: string): Option.Option<Place> {
	if (id === EVERYTHING) return Option.some(EVERYTHING)
	return Array.findFirst(APPS, app => placeId(app) === id)
}

// A page of an app Scope does not know.
export function isUnknown(place: Place) {
	return place !== EVERYTHING && !Array.contains(APPS, place)
}

// The run read last, once it has landed.
function runOf(model: Pick<Model, 'trace'>) {
	return Option.flatMap(model.trace, read =>
		pipe(
			AsyncResult.value(read.result),
			Option.filter(TraceRead.isAnyOf(['Present'])),
			Option.map(found => ({...outcomeOf(found.trace), id: read.id, trace: found.trace}))
		)
	)
}

// Where the page stands now, over the routes of every app.
export function pageAt(model: Model) {
	const rows = routeRowsOf(AsyncResult.value(model.overview), {saved: isSavedRead(model.overview)})
	return {
		place: Option.getOrElse(
			placeOf(model.route.search, {
				home: model.home,
				run: pipe(
					runOf(model),
					Option.filter(run => Option.contains(model.route.search.trace, run.id)),
					Option.flatMap(Struct.get('root')),
					Option.map(span => appName(span.service))
				)
			}),
			() => appToOpen(rows)
		),
		rows
	}
}

// What an answer settles once and later ones leave alone: the app the page opened on, and the apps' order until another range is read. A saved copy settles only the order, as it may still name yesterday's trouble.
export function settled(
	model: {readonly home: Model['home']; readonly order: Model['order']; readonly overview: Model['overview']},
	overview: Model['overview']
) {
	const rows = routeRowsOf(AsyncResult.value(overview), {saved: isSavedRead(overview)})
	const landed = Option.isSome(AsyncResult.value(overview))
	const kept = Option.isSome(AsyncResult.value(model.overview)) && !isSavedRead(model.overview)
	return {
		home: Option.orElse(model.home, () =>
			Option.liftPredicate(appToOpen(rows), () => landed && !isSavedRead(overview))
		),
		order: landed && !kept ? appOrder(rows) : model.order
	}
}

// The same page over another range, which starts at `from`. A run opened from it closes when it is older, as its bar and its route's figures are then gone; one not read yet closes when the range got shorter.
export function rangeSearch(
	model: {readonly route: Model['route']; readonly trace: Model['trace']},
	picked: {readonly from: DateTime.Utc; readonly range: Range}
): Search {
	const search = {...model.route.search, range: Option.liftPredicate(picked.range, range => range !== RANGE)}
	if (
		pipe(
			runOf(model),
			Option.filter(run => Option.contains(search.trace, run.id)),
			Option.match({
				onNone: () =>
					Duration.isLessThan(TIME_FRAME_DURATIONS[picked.range], TIME_FRAME_DURATIONS[rangeOf(model.route.search)]),
				onSome: run => DateTime.isLessThan(run.start, picked.from)
			})
		)
	) {
		return {...search, span: Option.none(), trace: Option.none()}
	}
	return search
}

// The URL whose run is read and drawn.
export function shownSearch(model: Model): Search {
	return runSearch(model.route.search, {...pageAt(model), shown: Option.flatMap(model.trace, Struct.get('route'))})
}

// The runs of the route chosen, which its own chart draws.
function chartRuns(model: Model) {
	return pipe(
		model.runs,
		Option.filter(
			read =>
				isRouteChosen(model.route.search) &&
				Option.contains(routeQueryOf(AsyncResult.value(model.overview), model.route.search), read.query)
		),
		Option.map(Struct.get('result'))
	)
}

// The page's chart: of the route while one is chosen, else of the whole place, which stays while a bar opens the run behind it.
function chartOf(
	model: Model,
	page: {
		readonly place: Place
		readonly route: Option.Option<RouteRow>
		readonly rows: readonly RouteRow[]
		readonly start: Option.Option<DateTime.Utc>
	}
) {
	const chosen = isRouteChosen(model.route.search)
	function drawn(axis: {readonly first: number; readonly slot: number}, latency: readonly Latency[]) {
		return {
			first: axis.first,
			latency,
			marked: Option.flatMap(page.start, start => slotOf(start, axis)),
			slot: axis.slot,
			// As bad as what the bars are of, whichever run stands open under them.
			tone: failedTone(chosen ? page.route : Array.head(lookOf(rowsAt(page.rows, page.place))))
		}
	}
	if (chosen) {
		return pipe(
			chartRuns(model),
			Option.flatMap(AsyncResult.value),
			Option.map(read => drawn(read, routeLatency(read)))
		)
	}
	const history = AsyncResult.value(model.history)
	return Option.map(history, read => drawn(read, latencyOf(history, page.place)))
}

// What keeps the page from being whole or current. Its chart and its run have no words of their own for a read that failed, so it says it for them, unless nothing could be read and its list says so.
function noticeOf(model: Model) {
	if (Option.isSome(blockingFailure(model.overview))) return undefined
	return pipe(
		[
			Option.some(model.overview),
			Option.some(model.history),
			chartRuns(model),
			Option.map(model.trace, Struct.get('result'))
		],
		Array.getSomes,
		Array.map(readProblem),
		Array.findFirst(Predicate.isNotUndefined),
		Option.getOrUndefined
	)
}

// Everything one page shows, in words and numbers: each surface draws it in its own way.
export function pageOf(model: Model) {
	const page = pageAt(model)
	const shown = shownSearch(model)
	const told = Option.flatMap(shown.trace, id => Array.findFirst(page.rows, row => row.run === id))
	// The run of the same route read before stands until the newer one the page now tells of lands, while it says the same of the route.
	const run = Option.filter(
		runOf(model),
		found =>
			Option.contains(shown.trace, found.id) ||
			(standsIn(model, routeKeyOf(AsyncResult.value(model.overview), shown)) &&
				Option.exists(told, row =>
					row.failing ? Option.isSome(found.failed) && found.line === failureOf(row) : Option.isNone(found.failed)
				))
	)
	const chosen = Option.filter(run, found => Option.contains(model.route.search.trace, found.id))
	const root = Option.flatMap(chosen, Struct.get('root'))
	const runtime = Option.map(root, found => Option.getOrElse(sideOf(found.service, found.runtime), () => found.runtime))
	// The route the URL or the page names, else the one the run a bar opened is of.
	const route = pipe(
		shown.operation,
		Option.flatMap(name =>
			Array.findFirst(
				page.rows,
				row =>
					row.key.name === name &&
					Option.contains(shown.app, row.app) &&
					!Option.exists(shown.side, side => side !== row.key.runtime)
			)
		),
		Option.orElse(() =>
			Array.findFirst(
				page.rows,
				row =>
					Option.exists(root, found => row.key.name === found.name && row.app === appName(found.service)) &&
					Option.contains(runtime, row.key.runtime)
			)
		)
	)
	// The route chosen when it ran nothing in the range.
	const missing = Option.filter(
		model.route.search.operation,
		() => isRouteChosen(model.route.search) && Option.isNone(model.route.search.trace) && Option.isNone(route)
	)
	const unread = Option.exists(model.trace, read => Option.isSome(blockingFailure(read.result)))
	return {
		apps: appFaces({
			history: AsyncResult.value(model.history),
			loading: AsyncResult.isInitial(model.overview),
			order: model.order,
			rows: page.rows
		}),
		chart: chartOf(model, {place: page.place, route, rows: page.rows, start: Option.map(chosen, Struct.get('start'))}),
		// Whether what the page answers with is still on its way: its chart, or the run it shows for the first time.
		landing:
			AsyncResult.isInitial(model.history) ||
			(Option.isNone(run) &&
				AsyncResult.isInitial(tracedOf(model, shown).read) &&
				Option.isSome(tracedOf(model, shown).id)),
		lead: leadOf({
			chosen,
			picked: Option.isSome(model.route.search.operation),
			place: page.place,
			route,
			rows: page.rows
		}),
		missing,
		notice: noticeOf(model),
		place: page.place,
		// Nothing ran there in the range, which the page then says once.
		quiet: Option.isNone(run) && (Array.isReadonlyArrayEmpty(rowsAt(page.rows, page.place)) || Option.isSome(missing)),
		read: paneRead(model.overview, 'routes'),
		// The route whose run is shown or on its way; none while that run cannot be read, so its row still stands in a list without it.
		route: Option.filter(route, () => Option.isSome(run) || !unread),
		// The routes of the app, the one shown among them; of every app, those that need a look.
		routes: page.place === EVERYTHING ? lookOf(page.rows) : routesOf(rowsAt(page.rows, page.place)),
		run: Option.map(run, found => ({
			...stepsOf(timelineOf(found.trace.spans, found.trace.durationMs, found.trace.failure), {
				all: model.allSteps,
				kept: Array.getSomes([
					Option.map(found.root, SpanLocator.of),
					Option.map(found.failed, SpanLocator.of),
					shown.span
				]),
				omitted: found.trace.omitted
			}),
			chosen: Option.isSome(chosen),
			duration: durationOf(found.duration),
			failed: Option.isSome(found.failed),
			id: found.id,
			start: found.start
		})),
		// A run a link names that Scope no longer keeps.
		runGone: Option.exists(
			model.trace,
			read =>
				Option.contains(model.route.search.trace, read.id) &&
				Option.exists(AsyncResult.value(read.result), TraceRead.isAnyOf(['Missing']))
		),
		tone: failedTone(route),
		// The small chart of each route of the app shown, by its side and name.
		trends: pipe(
			model.trends,
			Option.filter(read => read.query.app === page.place && read.query.range === rangeOf(model.route.search)),
			// One that failed leaves the rows without charts, not waiting for them.
			Option.flatMap(read =>
				Option.orElse(AsyncResult.value(read.result), () =>
					Option.map(blockingFailure(read.result), Array.empty<RouteTrend>)
				)
			),
			Option.map(Record.fromIterableBy(trend => `${trend.runtime}:${trend.name}`))
		)
	}
}

// The bar pointed at as the server asks for it: of the route while one is chosen, else of the page's place.
export function runBehindOf(model: Model, at: number) {
	return RunBehind.make({
		app: Option.filter(Option.some(pageAt(model).place), (app): app is AppName => app !== EVERYTHING),
		at,
		operation: Option.map(routeQueryOf(AsyncResult.value(model.overview), model.route.search), OperationKey.of),
		range: rangeOf(model.route.search)
	})
}
