import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, String, Struct, pipe} from 'effect'

import {durationOf} from '@deslop/components/format'
import {AppName} from '@deslop/runtime/shared/activity'

import {ScopeRoute, levelOf, canvasSearch, deployPath, routeQueryOf} from '#reads'

import {select, traceSearch} from './screen.ts'

import {lookOf, operationFacesOf, routeRowsOf, slowestOf} from '#directory/screen.ts'
import {OperationRow, OperationsAnswer} from '#search/contract.ts'
import {Operation, OperationKey, OperationTrace, Overview, TellingRun, TraceId} from '#telemetry/contract.ts'
import type {OperationState} from '#telemetry/contract.ts'

const stash = AppName.make('stash')
const deploy = AppName.make('deploy')
const NOON = DateTime.makeUnsafe('2026-12-14T12:00:00Z')

function searchOf(url: string) {
	return Option.getOrThrow(ScopeRoute.parse(url)).search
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
		p50Ms: Duration.millis(10),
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

it('opens a notification’s route whatever its side, at the run it names', () => {
	const notice = searchOf(`/?operation=POST%20%2Fnotes&app=stash&trace=${traceId(3)}`)
	assert.deepStrictEqual(
		Option.map(routeQueryOf(overview, notice), query => OperationKey.id(OperationKey.of(query))),
		Option.some(OperationKey.id(OperationKey.make({app: stash, name: 'POST /notes', runtime: 'server'})))
	)
	// Without a side in the address, its slots wait for the overview to say which side ran it.
	assert.isTrue(Option.isNone(routeQueryOf(Option.none(), notice)))
	assert.strictEqual(levelOf(notice), 2)
	assert.strictEqual(deployPath(stash), '/?app=user%3Adeslop-stash.service')
})

it('keeps the range and the app when a route or another run is chosen', () => {
	const search = searchOf('/?app=stash&range=24h')
	const key = OperationKey.make({app: stash, name: 'GET /pages', runtime: 'server'})
	const opened = select(search, {operation: key, spanId: Option.none(), traceId: Option.some(traceId(5))})
	assert.strictEqual(
		ScopeRoute.print(ScopeRoute.Home({search: traceSearch(opened, traceId(4))})),
		`/?app=stash&operation=GET+%2Fpages&range=24h&side=server&trace=${traceId(4)}`
	)
	assert.deepStrictEqual(Array.map([canvasSearch(), search, opened], levelOf), [0, 1, 2])
})
