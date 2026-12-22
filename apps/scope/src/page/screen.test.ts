import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Number, Option, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AppName} from '@deslop/runtime/shared/activity'

import {EVERYTHING, ScopeRoute, canvasSearch} from '#reads'

import {
	appFaces,
	appOrder,
	appToOpen,
	latencyOf,
	latencyPoints,
	leadOf,
	placeId,
	placeOf,
	placeOfId,
	placeSearch,
	rangeSearch,
	routeToShow,
	runSearch,
	settled,
	slotOf,
	stepsOf
} from './screen.ts'

import {History, HeatSlot} from '#activity/contract.ts'
import {routeRowsOf} from '#directory/screen.ts'
import {
	Operation,
	OperationKey,
	Overview,
	ServiceName,
	SpanId,
	SpanLocator,
	TellingRun,
	TraceId,
	TraceRead,
	TraceSpan,
	TraceTree
} from '#telemetry/contract.ts'
import type {OperationState} from '#telemetry/contract.ts'
import {timelineOf} from '#traces/screen.ts'

const stash = AppName.make('stash')
const opm = AppName.make('opm')
const NOON = DateTime.makeUnsafe('2026-12-14T12:00:00Z')
const HOUR = Option.some('1h' as const)
const NOWHERE = {home: Option.none<AppName>(), run: Option.none<AppName>()}

function traceId(index: number) {
	return TraceId.make(String.padStart(index.toString(16), 32, '0'))
}

function operation(name: string, state: OperationState, p95: number, run: number) {
	return Operation.make({
		count: 10,
		failures: state === 'healthy' || state === 'slow' ? 0 : 4,
		name,
		p50Ms: Duration.millis(10),
		p95Ms: Duration.millis(p95),
		runtime: 'server',
		state,
		telling: TellingRun.make({failure: Option.none(), id: traceId(run), start: NOON}),
		usualMs: Option.none()
	})
}

function rowsWith(apps: Overview['apps']) {
	return routeRowsOf(Option.some(Overview.make({apps})), {saved: false})
}

const calm = [operation('notes.list', 'healthy', 90, 1), operation('notes.read', 'healthy', 40, 2)]
const troubled = rowsWith([
	{name: stash, operations: calm},
	{name: opm, operations: [operation('chapters.read', 'healthy', 900, 3), operation('library.sync', 'failing', 60, 4)]}
])

it('opens on the app that needs a look, else on the one with the slowest route', () => {
	assert.strictEqual(appToOpen(troubled), opm)
	assert.strictEqual(appToOpen(rowsWith([{name: stash, operations: calm}])), stash)
	const faces = appFaces({history: Option.none(), loading: false, order: appOrder(troubled), rows: troubled})
	assert.strictEqual(faces[0]?.app, opm)
	assert.deepStrictEqual(pipe(faces, Array.take(2), Array.map(Struct.pick(['failures', 'quiet']))), [
		{failures: 4, quiet: false},
		{failures: 0, quiet: true}
	])
})

it('shows the run of the route that needs a look, keeps the route shown while nothing worse comes up, and none for every app at once', () => {
	const failing = rowsWith([
		{name: opm, operations: [operation('library.sync', 'failing', 60, 4), operation('push.send', 'failing', 50, 5)]}
	])
	const second = OperationKey.make({app: opm, name: 'push.send', runtime: 'server'})
	assert.deepStrictEqual(
		Option.map(routeToShow(failing, Option.some(second)), Struct.get('name')),
		Option.some('push.send')
	)
	// A healthy route shown before gives way to one that fails.
	const healthy = OperationKey.make({app: opm, name: 'chapters.read', runtime: 'server'})
	assert.deepStrictEqual(
		Option.map(routeToShow(troubled, Option.some(healthy)), Struct.get('name')),
		Option.some('library.sync')
	)
	const search = canvasSearch(HOUR)
	const page = {rows: troubled, shown: Option.none<OperationKey>()}
	assert.deepStrictEqual(runSearch(search, {...page, place: opm}).trace, Option.some(traceId(4)))
	assert.deepStrictEqual(runSearch(search, {...page, place: EVERYTHING}).trace, Option.none())
	// A route chosen that ran nothing in the range shows no other's run.
	const chosen = {...search, app: Option.some(opm), operation: Option.some('gone')}
	assert.deepStrictEqual(runSearch(chosen, {...page, place: opm}), chosen)
	// The run a bar opened stays, whatever its route.
	const opened = {...search, trace: Option.some(traceId(9))}
	assert.deepStrictEqual(runSearch(opened, {...page, place: opm}), opened)
})

function lead(place: AppName, name: string, options: {readonly picked: boolean}) {
	const route = Array.findFirst(troubled, row => row.key.name === name)
	return Struct.pick(leadOf({chosen: Option.none(), picked: options.picked, place, route, rows: troubled}), [
		'line',
		'route'
	])
}

it('leads a healthy app with all its runs, and names a route only when it is chosen or is what is wrong', () => {
	assert.deepStrictEqual(lead(stash, 'notes.list', {picked: false}), {
		line: '20 runs, none failed',
		route: Option.none()
	})
	assert.deepStrictEqual(lead(stash, 'notes.list', {picked: true}), {
		line: '10 runs, none failed',
		route: Option.some('notes.list')
	})
	assert.deepStrictEqual(lead(opm, 'library.sync', {picked: false}).route, Option.some('library.sync'))
})

it('keeps every place in the URL and in the sidebar', () => {
	for (const place of [EVERYTHING, opm] as const) {
		const url = ScopeRoute.print(ScopeRoute.Home({search: placeSearch(place, Option.some('24h'))}))
		const read = Option.getOrThrow(ScopeRoute.parse(url)).search
		assert.deepStrictEqual(placeOf(read, NOWHERE), Option.some(place))
		assert.strictEqual(Option.getOrUndefined(read.range), '24h')
		assert.deepStrictEqual(placeOfId(placeId(place)), Option.some(place))
	}
	assert.deepStrictEqual(placeOfId('route:nothing'), Option.none())
	// With nothing in the URL the page stays on its home; a link to a run alone opens its app.
	const home = {home: Option.some(stash), run: Option.some(opm)}
	assert.deepStrictEqual(placeOf(canvasSearch(HOUR), home), Option.some(stash))
	assert.deepStrictEqual(placeOf({...canvasSearch(HOUR), trace: Option.some(traceId(1))}, home), Option.some(opm))
})

it('draws the slowest of every app in a slot, and any failure in it', () => {
	const history = Option.some(
		History.make({
			apps: [
				{name: stash, slots: [HeatSlot.make({at: 101, durationMs: Duration.millis(80), failures: 1, runs: 2})]},
				{
					name: opm,
					slots: [
						HeatSlot.make({at: 101, durationMs: Duration.millis(200), failures: 0, runs: 1}),
						HeatSlot.make({at: 160, durationMs: Duration.millis(900), failures: 0, runs: 1})
					]
				}
			],
			first: 100,
			slot: 60_000
		})
	)
	assert.deepStrictEqual(latencyOf(history, EVERYTHING), [{at: 1, failed: true, ms: 200}])
	assert.deepStrictEqual(latencyOf(history, stash), [{at: 1, failed: true, ms: 80}])
	const points = latencyPoints(latencyOf(history, opm))
	assert.deepStrictEqual([points.points.length, points.points[1], points.toned], [60, 1, []])
	const first = Math.floor(DateTime.toEpochMillis(NOON) / 60_000)
	assert.deepStrictEqual(slotOf(NOON, {first, slot: 60_000}), Option.some(0))
	assert.deepStrictEqual(slotOf(NOON, {first: Number.increment(first), slot: 60_000}), Option.none())
})

function span(id: number, duration: number, parent: Option.Option<TraceSpan>, status: TraceSpan['status'] = 'ok') {
	return TraceSpan.make({
		depth: Option.match(parent, {onNone: Function.constant(0), onSome: above => Number.increment(above.depth)}),
		duration: Option.some(Duration.millis(duration)),
		durationMs: Duration.millis(duration),
		error: Option.none(),
		exception: Option.none(),
		name: `step.${id}`,
		offsetMs: Duration.millis(id),
		parent: Option.map(parent, SpanLocator.of),
		run: Option.none(),
		runtime: 'server',
		service: ServiceName.make('@deslop/opm-server'),
		spanId: SpanId.make(String.padStart(`${id}`, 16, '0')),
		start: NOON,
		status,
		traceId: traceId(1),
		version: Option.none()
	})
}

it('cuts a long run to where it broke, what led there and its longest steps, in the order they ran', () => {
	const root = span(1, 1000, Option.none())
	const quick = Array.makeBy(20, index => span(10 + index, 20 + index, Option.some(root)))
	const leads = span(40, 3, Option.some(root))
	const broke = span(41, 1, Option.some(leads), 'failed')
	const chart = timelineOf([root, ...quick, leads, broke], root.durationMs)
	const cut = stepsOf(chart, {all: false, kept: [], omitted: 0})
	assert.deepStrictEqual(
		Array.map(cut.rows, row => row.span.name),
		['step.1', 'step.25', 'step.26', 'step.27', 'step.28', 'step.29', 'step.40', 'step.41']
	)
	assert.strictEqual(cut.hidden, 15)
	assert.strictEqual(stepsOf(chart, {all: true, kept: [], omitted: 0}).rows.length, 23)
	// What the server left out counts among the rest, and is named once every step sent is shown.
	assert.strictEqual(stepsOf(chart, {all: false, kept: [], omitted: 100}).hidden, 115)
	assert.strictEqual(stepsOf(chart, {all: true, kept: [], omitted: 100}).omitted, 100)
	// Where it broke and the step a link names show however deep they ran, with what they ran in.
	const deep = Array.mapAccum(Array.range(50, 80), root, (above, id) => {
		const under = span(id, 2, Option.some(above), id === 80 ? 'failed' : 'ok')
		return [under, under]
	})[1]
	const linked = span(90, 1, Option.some(root))
	const names = Array.map(
		stepsOf(timelineOf([root, ...deep, linked], root.durationMs), {
			all: false,
			kept: [SpanLocator.of(linked)],
			omitted: 0
		}).rows,
		row => row.span.name
	)
	assert.deepStrictEqual(names, ['step.1', 'step.75', 'step.76', 'step.77', 'step.78', 'step.79', 'step.80', 'step.90'])
	// One more row than fits would only hide itself.
	assert.strictEqual(stepsOf(Array.take(chart, 9), {all: false, kept: [], omitted: 0}).hidden, 0)
})

it('keeps the app it opened on and the order of the apps while the figures move, and sorts them again for another range', () => {
	const calmOverview = Overview.make({apps: [{name: stash, operations: calm}]})
	const failing = Overview.make({apps: [{name: opm, operations: [operation('library.sync', 'failing', 60, 4)]}]})
	const nothing = {home: Option.none<AppName>(), order: [], overview: AsyncResult.initial()}
	const opened = settled(nothing, AsyncResult.success(calmOverview))
	assert.deepStrictEqual(opened.home, Option.some(stash))
	const moved = settled({...opened, overview: AsyncResult.success(calmOverview)}, AsyncResult.success(failing))
	assert.deepStrictEqual(moved, opened)
	const ranged = settled({...opened, overview: AsyncResult.initial()}, AsyncResult.success(failing))
	assert.deepStrictEqual([ranged.home, ranged.order[0]], [Option.some(stash), opm])
})

it('closes a run older than the range chosen, and keeps one still in it', () => {
	const id = traceId(1)
	const run = span(1, 10, Option.none())
	const tree = TraceTree.make({
		durationMs: run.durationMs,
		failure: Option.none(),
		id,
		root: Option.some(SpanLocator.of(run)),
		spans: [run],
		start: NOON
	})
	const model = {
		route: ScopeRoute.Home({search: {...placeSearch(stash, Option.some('24h')), trace: Option.some(id)}}),
		trace: Option.some({
			id,
			result: AsyncResult.success(TraceRead.cases.Present.make({page: 0, pages: 1, trace: tree})),
			route: Option.none()
		})
	}
	const before = DateTime.subtractDuration(NOON, Duration.minutes(5))
	const after = DateTime.addDuration(NOON, Duration.hours(1))
	assert.deepStrictEqual(rangeSearch(model, {from: after, range: '1h'}).trace, Option.none())
	assert.deepStrictEqual(rangeSearch(model, {from: after, range: '1h'}).app, Option.some(stash))
	assert.deepStrictEqual(rangeSearch(model, {from: before, range: '1h'}).trace, Option.some(id))
	// One still being read closes only for a shorter range.
	const unread = {...model, trace: Option.none()}
	assert.deepStrictEqual(rangeSearch(unread, {from: before, range: '1h'}).trace, Option.none())
	assert.deepStrictEqual(rangeSearch(unread, {from: before, range: '7d'}).trace, Option.some(id))
})
