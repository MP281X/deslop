import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {durationOf} from '@deslop/components/format'

import {ScopeRoute, appOf, levelOf, sectionOf, sectionSearch} from '#reads'

import {appSearch, logSearch, parentSearch, select, selectionOf, traceSearch} from './screen.ts'

import {History, HistoryApp} from '#activity/contract.ts'
import {appRowsOf, defaultSearch, foundOf, lookOf, operationFacesOf, routeRowsOf, slowestOf} from '#directory/screen.ts'
import {metricSearch} from '#metrics/screen.ts'
import {OperationRow, OperationsAnswer} from '#search/contract.ts'
import {AppName, OperationKey, OperationTrace, TraceId} from '#telemetry/contract.ts'
import type {OperationState} from '#telemetry/contract.ts'
import {runsOf} from '#traces/screen.ts'

const stash = AppName.make('stash')
const deploy = AppName.make('deploy')
const NOON = DateTime.makeUnsafe('2026-12-14T12:00:00Z')

function searchOf(url: string) {
	return Option.getOrThrow(ScopeRoute.parse(url)).search
}

function print(search: ScopeRoute['search']) {
	return ScopeRoute.print(ScopeRoute.Home({search}))
}

function traceId(index: number) {
	return TraceId.make(String.padStart(index.toString(16), 32, '0'))
}

// A run `minutes` after noon that took `ms`, failed in `span` when it names one.
function run(index: number, ms: number, failed: Option.Option<string> = Option.none()) {
	return OperationTrace.make({
		duration: Duration.millis(ms),
		failure: Option.map(failed, span => ({error: Option.some('Timeout'), span})),
		id: traceId(index),
		label: Option.none(),
		slowest: Option.none(),
		start: DateTime.add(NOON, {minutes: index})
	})
}

function operation(
	name: string,
	state: OperationState,
	traces: readonly OperationTrace[],
	figures: {readonly p95: number; readonly usual?: number}
) {
	return {
		count: traces.length,
		failures: Array.countBy(traces, trace => Option.isSome(trace.failure)),
		name,
		p50Ms: Duration.millis(figures.p95 / 2),
		p95Ms: Duration.millis(figures.p95),
		runtime: 'server' as const,
		state,
		traces,
		usualMs: Option.map(Option.fromUndefinedOr(figures.usual), Duration.millis)
	}
}

const failing = operation(
	'POST /notes',
	'failing',
	[run(1, 40, Option.some('INSERT notes')), run(2, 900), run(3, 60, Option.some('SELECT'))],
	{p95: 100}
)
const slow = operation('GET /pages', 'slow', [run(4, 300), run(5, 1200)], {p95: 1200, usual: 280})
const quick = Array.makeBy(4, index =>
	operation(`GET /quick/${index}`, 'healthy', [run(10 + index, 10 * Number.increment(index))], {
		p95: 10 * Number.increment(index)
	})
)
const overview = Option.some({
	apps: [
		{name: stash, operations: [failing, slow]},
		{name: deploy, operations: quick}
	]
})

it('lands Deploy’s links on the app they name: its routes open on the Overview, its logs on Logs', () => {
	const app = searchOf('/?source=stash')
	assert.deepStrictEqual([sectionOf(app), appOf(app), levelOf(app)], ['overview', Option.some(stash), 0])
	// A crash notice opens the app's logs over the default window.
	const crash = searchOf('/?source=deploy&view=logs')
	assert.deepStrictEqual([sectionOf(crash), appOf(crash), levelOf(crash)], ['logs', Option.some(deploy), 0])
	assert.strictEqual(print(crash), '/?source=deploy&view=logs')
	// A line opened from them returns to the same app's lines.
	const line = logSearch(crash, {span: Option.none(), trace: traceId(1)})
	assert.deepStrictEqual(appOf(parentSearch(line, {dismissed: false})), Option.some(deploy))
})

it('opens a notification’s route whatever its side, at the run it names, with Back to the route’s runs', () => {
	const notice = searchOf(`/?operation=POST%20%2Fnotes&source=stash&trace=${traceId(3)}`)
	const selection = selectionOf(overview, notice)
	assert.deepStrictEqual(
		Option.map(selection.activeKey, OperationKey.id),
		Option.some(OperationKey.id(OperationKey.make({app: stash, name: 'POST /notes', runtime: 'server'})))
	)
	assert.deepStrictEqual(
		Option.map(selection.activeTrace, trace => Option.isSome(trace.summary)),
		Option.some(true)
	)
	assert.strictEqual(levelOf(notice), 2)
	const runs = parentSearch(notice, {dismissed: false})
	assert.deepStrictEqual([levelOf(runs), runs.trace], [1, Option.none()])
	assert.strictEqual(print(parentSearch(runs, {dismissed: false})), '/')
})

it('steps back from a span to its run, from a run to its route, and from anything to its section with its app', () => {
	const logs = {...sectionSearch('logs'), app: Option.some(stash)}
	const logged = logSearch(logs, {span: Option.none(), trace: traceId(1)})
	assert.strictEqual(levelOf(logged), 1)
	assert.strictEqual(print(parentSearch(logged, {dismissed: false})), print(logs))
	const metric = metricSearch(sectionSearch('metrics'), {app: stash, name: 'rpc.requests'})
	assert.strictEqual(sectionOf(metric), 'metrics')
	assert.strictEqual(print(parentSearch(metric, {dismissed: false})), '/?view=metrics')
	const key = OperationKey.make({app: stash, name: 'GET /pages', runtime: 'server'})
	const opened = select(appSearch(sectionSearch('overview'), stash), {
		operation: key,
		spanId: Option.none(),
		traceId: Option.some(traceId(5))
	})
	const another = traceSearch(parentSearch(opened, {dismissed: false}), traceId(4))
	assert.strictEqual(levelOf(another), 2)
	// Dismissing the detail closes everything open, keeping the app open under its row.
	assert.strictEqual(print(parentSearch(another, {dismissed: true})), '/?app=stash')
})

it('opens one app under its row at a time, and closes it on a second press', () => {
	const home = sectionSearch('overview')
	const open = appSearch(home, stash)
	assert.deepStrictEqual(appOf(open), Option.some(stash))
	assert.deepStrictEqual(appOf(appSearch(open, deploy)), Option.some(deploy))
	assert.deepStrictEqual(appOf(appSearch(open, stash)), Option.none())
})

it('says what needs a look, the worst first, each opening its newest failure or slowest run', () => {
	const routes = routeRowsOf(overview, {saved: false})
	const look = lookOf(routes)
	assert.deepStrictEqual(Array.map(look, Struct.get('name')), ['POST /notes'])
	assert.deepStrictEqual(Array.map(look, Struct.get('run')), [traceId(3)])
	assert.deepStrictEqual(Array.map(look, Struct.get('line')), ['2/3 failed · Stash · Timeout in SELECT'])
	assert.deepStrictEqual(Array.map(look, Struct.get('figure')), [durationOf(Duration.millis(100))])
	// The slowest of the rest by p95, three at most.
	const slowest = slowestOf(routes)
	assert.deepStrictEqual(Array.map(slowest, Struct.get('name')), ['GET /pages', 'GET /quick/3', 'GET /quick/2'])
	assert.strictEqual(slowest[0]?.run, traceId(5))
	assert.strictEqual(
		slowest[0]?.line,
		`Slower than usual · Stash · usually ${durationOf(Duration.millis(280))} · 2 runs`
	)
})

it('counts pinned routes for their apps but only lists each route once, including in search', () => {
	const routes = routeRowsOf(overview, {saved: false})
	const history = History.make({
		apps: Array.map([stash, deploy], name =>
			HistoryApp.make({name, operations: [], slots: [], state: name === stash ? 'failing' : 'healthy'})
		),
		first: 0,
		slot: 60_000
	})
	const apps = appRowsOf(Option.some(history), overview, routes, slowestOf(routes))
	assert.deepStrictEqual(
		Array.map(apps, app => [app.name, app.pinned, Array.map(app.routes, Struct.get('name'))]),
		[
			['Deploy', '2 routes above', ['GET /quick/0', 'GET /quick/1']],
			['Stash', '2 routes above', []]
		]
	)
	const result = foundOf('deploy', routes, apps)
	assert.deepStrictEqual(
		[result.routes.length, result.apps[0]?.pinned, result.apps[0]?.routes.length],
		[4, '4 routes above', 0]
	)
})

it('draws list_operations’ answer with the same faces the Overview draws', () => {
	const answer = OperationsAnswer.make({
		apps: [
			{
				app: stash,
				operations: [
					OperationRow.make({
						failedTraces: Option.some(2),
						failure: Option.some({error: Option.some('Timeout'), span: 'SELECT', trace: traceId(3)}),
						name: 'POST /notes',
						p50Ms: Duration.millis(50),
						p95Ms: Duration.millis(100),
						runs: 3,
						side: Option.some('server'),
						slowest: traceId(2),
						state: 'failing',
						usualMs: Option.none()
					})
				]
			}
		],
		nextCursor: Option.none()
	})
	const page = pipe(routeRowsOf(overview, {saved: false}), Array.head, Option.getOrThrow)
	const view = pipe(answer, operationFacesOf, Array.head, Option.getOrThrow)
	assert.deepStrictEqual([view.id, view.name, view.line, view.figure], [page.id, page.name, page.line, page.figure])
})

it('lists a route’s failed runs first, the newest first, then the slowest', () => {
	const now = DateTime.add(NOON, {hours: 1})
	assert.deepStrictEqual(Array.map(runsOf(failing.traces, now, Option.some(failing.name)), Struct.get('id')), [
		traceId(3),
		traceId(1),
		traceId(2)
	])
})

it('opens the first route that needs a look beside an Overview with nothing chosen, and only there', () => {
	const home = ScopeRoute.Home({search: sectionSearch('overview')})
	const model = {besideShown: true, overview: AsyncResult.success(Option.getOrThrow(overview)), route: home}
	const shown = Option.getOrThrow(defaultSearch(model))
	assert.deepStrictEqual([shown.operation, shown.trace], [Option.some('POST /notes'), Option.some(traceId(3))])
	assert.isTrue(Option.isNone(defaultSearch({...model, besideShown: false})))
	assert.isTrue(Option.isNone(defaultSearch({...model, route: ScopeRoute.Home({search: sectionSearch('logs')})})))
})

it('shows the slowest route’s run when every route is healthy', () => {
	const shown = defaultSearch({
		besideShown: true,
		overview: AsyncResult.success({apps: [{name: deploy, operations: quick}]}),
		route: ScopeRoute.Home({search: sectionSearch('overview')})
	})
	assert.deepStrictEqual(Option.flatMap(shown, Struct.get('trace')), Option.some(traceId(13)))
})
