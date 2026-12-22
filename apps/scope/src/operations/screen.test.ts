import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {durationOf} from '@deslop/components/format'
import {AppName} from '@deslop/runtime/shared/activity'

import {ScopeRoute, appOf, levelOf, canvasSearch, deployPath, routeQueryOf} from '#reads'

import {logSearch, parentSearch, select, selectionOf, traceSearch} from './screen.ts'

import {History} from '#activity/contract.ts'
import {canvasRoutes, defaultSearch, lookOf, operationFacesOf, routeRowsOf, slowestOf} from '#directory/screen.ts'
import {metricSearch} from '#metrics/screen.ts'
import {OperationRow, OperationsAnswer} from '#search/contract.ts'
import {
	Operation,
	OperationKey,
	OperationTrace,
	Overview,
	TellingRun,
	TraceId,
	TraceRead,
	TraceTree
} from '#telemetry/contract.ts'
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

// A route whose row opens the run given.
function operation(
	name: string,
	state: OperationState,
	telling: OperationTrace,
	figures: {readonly count?: number; readonly failures?: number; readonly p95: number; readonly usual?: number}
) {
	return Operation.make({
		count: figures.count ?? 1,
		failures: figures.failures ?? 0,
		name,
		p95Ms: Duration.millis(figures.p95),
		runtime: 'server',
		state,
		telling: TellingRun.make(Struct.pick(telling, ['failure', 'id', 'start'])),
		usualMs: Option.map(Option.fromUndefinedOr(figures.usual), Duration.millis)
	})
}

const failing = operation('POST /notes', 'failing', run(3, 60, Option.some('SELECT')), {
	count: 3,
	failures: 2,
	p95: 100
})
const slow = operation('GET /pages', 'slow', run(5, 1200), {count: 2, p95: 1200, usual: 280})
const quick = Array.makeBy(4, index =>
	operation(`GET /quick/${index}`, 'healthy', run(10 + index, 10 * Number.increment(index)), {
		p95: 10 * Number.increment(index)
	})
)
const overview = Option.some(
	Overview.make({
		apps: [
			{name: stash, operations: [failing, slow]},
			{name: deploy, operations: quick}
		]
	})
)

it('keeps the app, range and failure filter together through a log and Back', () => {
	const search = searchOf('/?app=stash&failures=1&range=24h')
	const line = logSearch(search, {span: Option.none(), trace: traceId(1)})
	assert.deepStrictEqual(parentSearch(line, {dismissed: false}), search)
	assert.deepStrictEqual(appOf(searchOf('/?source=deploy')), Option.some(deploy))
	assert.strictEqual(deployPath(stash), '/?app=user%3Adeslop-stash.service')
})

it('opens a notification’s route whatever its side, at the run it names, with Back to the route’s runs', () => {
	const notice = searchOf(`/?operation=POST%20%2Fnotes&source=stash&trace=${traceId(3)}`)
	const selection = selectionOf(overview, notice)
	assert.deepStrictEqual(
		Option.map(selection.activeKey, OperationKey.id),
		Option.some(OperationKey.id(OperationKey.make({app: stash, name: 'POST /notes', runtime: 'server'})))
	)
	assert.deepStrictEqual(Option.map(selection.activeTrace, Struct.get('id')), Option.some(traceId(3)))
	// Without a side in the address, its runs wait for the overview to say which side ran it.
	assert.deepStrictEqual(Option.map(routeQueryOf(overview, notice), OperationKey.of), selection.activeKey)
	assert.isTrue(Option.isNone(routeQueryOf(Option.none(), notice)))
	assert.strictEqual(levelOf(notice), 2)
	const runs = parentSearch(notice, {dismissed: false})
	assert.deepStrictEqual([levelOf(runs), runs.trace], [1, Option.none()])
	assert.strictEqual(print(parentSearch(runs, {dismissed: false})), '/')
})

it('steps back from a span to its run, from a run to its route, and from anything to its section with its app', () => {
	const logs = {...canvasSearch(), app: Option.some(stash)}
	const logged = logSearch(logs, {span: Option.none(), trace: traceId(1)})
	assert.strictEqual(levelOf(logged), 1)
	assert.strictEqual(print(parentSearch(logged, {dismissed: false})), print(logs))
	const metric = metricSearch(canvasSearch(), {app: stash, name: 'rpc.requests'})
	assert.deepStrictEqual(metric.metric, Option.some('rpc.requests'))
	assert.strictEqual(print(parentSearch(metric, {dismissed: false})), '/')
	const key = OperationKey.make({app: stash, name: 'GET /pages', runtime: 'server'})
	const opened = select(logs, {operation: key, spanId: Option.none(), traceId: Option.some(traceId(5))})
	const another = traceSearch(parentSearch(opened, {dismissed: false}), traceId(4))
	assert.strictEqual(levelOf(another), 2)
	// Dismissing the detail closes everything open, keeping the app open under its row.
	assert.strictEqual(print(parentSearch(another, {dismissed: true})), '/?app=stash')
})

it('says what needs a look, the worst first, each opening its newest failure or slowest run', () => {
	const routes = routeRowsOf(overview, {saved: false})
	const look = lookOf(routes)
	assert.deepStrictEqual(Array.map(look, Struct.get('name')), ['POST /notes'])
	assert.deepStrictEqual(Array.map(look, Struct.get('run')), [traceId(3)])
	assert.deepStrictEqual(Array.map(look, Struct.get('line')), ['2/3 failed · Stash · Timeout'])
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

it('filters both the routes and the automatic detail by app and failures', () => {
	const model = {
		besideShown: true,
		overview: AsyncResult.success(Option.getOrThrow(overview)),
		route: ScopeRoute.Home({search: searchOf('/?app=deploy')})
	}
	assert.strictEqual(canvasRoutes(model).length, 4)
	assert.deepStrictEqual(Option.flatMap(defaultSearch(model), Struct.get('source')), Option.some(deploy))
	const failures = {...model, route: ScopeRoute.Home({search: searchOf('/?app=deploy&failures=1')})}
	assert.deepStrictEqual(canvasRoutes(failures), [])
	assert.isTrue(Option.isNone(defaultSearch(failures)))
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
	const runs = [run(1, 40, Option.some('INSERT notes')), run(2, 900), run(3, 60, Option.some('SELECT'))]
	assert.deepStrictEqual(Array.map(runsOf(runs, now, Option.some(failing.name)), Struct.get('id')), [
		traceId(3),
		traceId(1),
		traceId(2)
	])
})

it('opens the first route that needs a look beside an Overview with nothing chosen, and only there', () => {
	const home = ScopeRoute.Home({search: canvasSearch()})
	const model = {besideShown: true, overview: AsyncResult.success(Option.getOrThrow(overview)), route: home}
	const shown = Option.getOrThrow(defaultSearch(model))
	assert.deepStrictEqual([shown.operation, shown.trace], [Option.some('POST /notes'), Option.some(traceId(3))])
	assert.isTrue(Option.isNone(defaultSearch({...model, besideShown: false})))
})

it('shows the slowest route’s run when every route is healthy', () => {
	const shown = defaultSearch({
		besideShown: true,
		overview: AsyncResult.success(Overview.make({apps: [{name: deploy, operations: quick}]})),
		route: ScopeRoute.Home({search: canvasSearch()})
	})
	assert.deepStrictEqual(Option.flatMap(shown, Struct.get('trace')), Option.some(traceId(13)))
})

it('keeps the healthy run it opened while its route is listed and the run is in the range', () => {
	const inspected = traceId(99)
	const opened = Option.some({
		id: inspected,
		result: AsyncResult.success(
			TraceRead.cases.Present.make({
				page: 0,
				pages: 1,
				trace: TraceTree.make({
					durationMs: Duration.millis(5),
					failure: Option.none(),
					id: inspected,
					spans: [],
					start: NOON
				})
			})
		),
		route: Option.some(OperationKey.make({app: deploy, name: 'GET /quick/1', runtime: 'server'}))
	})
	function shownSince(first: number) {
		return Option.flatMap(
			defaultSearch({
				besideShown: true,
				history: AsyncResult.success(History.make({apps: [], first, slot: 60_000})),
				overview: AsyncResult.success(Overview.make({apps: [{name: deploy, operations: quick}]})),
				route: ScopeRoute.Home({search: canvasSearch()}),
				trace: opened
			}),
			Struct.get('trace')
		)
	}
	const minute = DateTime.toEpochMillis(NOON) / 60_000
	assert.deepStrictEqual(shownSince(minute), Option.some(inspected))
	assert.deepStrictEqual(shownSince(Number.increment(minute)), Option.some(traceId(13)))
})
