import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, pipe} from 'effect'

import {momentOf, timeFormat} from '@deslop/components/board'

import {Activity, SLOTS} from './contract.ts'
import {
	appColor,
	appTextColor,
	barsOf,
	boardOf,
	figuresAt,
	groupsAt,
	indexOf,
	latencyLabel,
	listSearch,
	momentLabel,
	rowsAt
} from './screen.ts'

import {AppName} from '#telemetry/contract.ts'

const FIRST = 1000
const stash = AppName.make('stash')
const gateway = AppName.make('gateway')

function count(at: number, runs: number, failures: number) {
	return {at: FIRST + at, failures, runs}
}

function slot(at: number, runs: number, failures: number, p50Ms: number) {
	return {...count(at, runs, failures), p50Ms: Duration.millis(p50Ms)}
}

const activity = Activity.make({
	apps: [
		{name: stash, slots: [count(10, 20, 0), count(30, 40, 4), count(59, 5, 0)]},
		{name: gateway, slots: [count(30, 10, 1)]}
	],
	end: DateTime.makeUnsafe(0),
	first: FIRST,
	operations: [
		{app: stash, name: 'read', runtime: 'server', slots: [slot(10, 20, 0, 3), slot(30, 40, 4, 8)]},
		{app: gateway, name: 'discover', runtime: 'server', slots: [slot(30, 10, 1, 250)]}
	],
	slot: 1000
})
const board = boardOf(activity)

it('puts each slot at its index, the newest last, and leaves quiet slots empty', () => {
	assert.strictEqual(board.moments.length, SLOTS)
	assert.strictEqual(board.moments[10]?.runs, 20)
	assert.strictEqual(board.moments[59]?.runs, 5)
	assert.strictEqual(board.moments[0].runs, 0)
	assert.deepStrictEqual(indexOf(board, FIRST + 30), Option.some(30))
	assert.deepStrictEqual(indexOf(board, FIRST - 1), Option.none())
	assert.deepStrictEqual(indexOf(board, FIRST + SLOTS), Option.none())
})

it('sums the apps at a moment and starts at the busiest', () => {
	assert.strictEqual(board.moments[30]?.runs, 50)
	assert.strictEqual(board.moments[30]?.failures, 5)
	assert.strictEqual(board.peak, 30)
})

it('reads the failure rate as failed runs over all runs at the moment', () => {
	assert.strictEqual(figuresAt(board, 30).ring, 0.1)
	assert.strictEqual(figuresAt(board, 30).rate, '10%')
	assert.strictEqual(figuresAt(board, 0).ring, 0)
	assert.strictEqual(figuresAt(board, 0).rate, '—')
	assert.strictEqual(figuresAt({...board, moments: [{apps: {}, failures: 1, runs: 5000}]}, 0).rate, '<1%')
})

it('lists the operations that failed at the moment first, then the ones with most runs, and has no latency where none ran', () => {
	assert.deepStrictEqual(
		Array.map(rowsAt(board, 30), row => row.name),
		['read', 'discover']
	)
	assert.deepStrictEqual(
		Array.map(rowsAt(board, 10), row => [row.name, latencyLabel(row)]),
		[
			['read', '3 ms'],
			['discover', '—']
		]
	)
})

it('draws runs up and failures down in each app’s colour, brightest at the busiest moment', () => {
	const chart = barsOf(board, Function.identity)
	assert.deepStrictEqual(
		pipe(
			chart.total.up,
			Array.filter(bar => bar.x === 30),
			Array.map(bar => bar.color)
		),
		['gateway', 'stash']
	)
	assert.deepStrictEqual(Array.dedupe(Array.map(chart.total.down, bar => bar.x)), [30])
	const busiest = Array.filter(chart.total.up, bar => bar.x === 30)
	const quieter = Array.filter(chart.total.up, bar => bar.x === 10)
	assert.strictEqual(busiest[0]?.opacity, 1)
	assert.strictEqual((quieter[0]?.opacity ?? 1) < 1, true)
})

it('gives each app one full system colour, the same on a second look', () => {
	assert.strictEqual(appColor('dark', 'scope', []), '#ff9f0a')
	assert.strictEqual(appColor('light', 'auth', []), '#5856d6')
	assert.strictEqual(
		appColor('dark', 'dualos-api', ['dualos-api', 'scope']),
		appColor('dark', 'dualos-api', ['dualos-api'])
	)
})

it('opens the full list of every app from the home', () => {
	const search = listSearch({
		all: Option.none(),
		operation: Option.none(),
		pane: Option.none(),
		range: Option.some('7d'),
		side: Option.none(),
		source: Option.none(),
		span: Option.none(),
		trace: Option.none()
	})
	assert.deepStrictEqual(search.all, Option.some('1'))
	assert.deepStrictEqual(search.pane, Option.some('Operations'))
	assert.deepStrictEqual(search.range, Option.some('7d'))
})

it('keeps the app a list is opened for', () => {
	const search = listSearch({
		all: Option.none(),
		operation: Option.none(),
		pane: Option.none(),
		range: Option.none(),
		side: Option.none(),
		source: Option.some(stash),
		span: Option.none(),
		trace: Option.none()
	})
	assert.deepStrictEqual(search.all, Option.none())
	assert.deepStrictEqual(search.source, Option.some(stash))
})

it('names a slot by the time it starts, whole slots from the epoch', () => {
	const hour = Math.floor(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T12:00:00Z')) / 60_000)
	const slots = {...board, first: hour, slot: 60_000}
	assert.strictEqual(
		momentLabel(slots, '1h', 0),
		timeFormat('1h').format(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T12:00:00Z')))
	)
	assert.strictEqual(
		momentLabel(slots, '1h', 5),
		timeFormat('1h').format(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T12:05:00Z')))
	)
})

it('names slots under a minute by their seconds, so neighbours read differently', () => {
	const start = Math.floor(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T23:33:40Z')) / 10_000)
	const slots = {...board, first: start, slot: 10_000}
	assert.notStrictEqual(momentLabel(slots, '10m', 0), momentLabel(slots, '10m', 1))
	assert.strictEqual(
		momentLabel(slots, '10m', 1),
		momentOf('10m', 10_000, DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T23:33:50Z')))
	)
})

it('reads every app’s text colour at 4.5:1, indigo included', () => {
	assert.strictEqual(appTextColor('dark', 'auth', []), '#7d7aff')
	assert.strictEqual(appTextColor('light', 'auth', []), '#3634a3')
	assert.strictEqual(appTextColor('dark', 'portfolio', []), '#66d4cf')
})

it('groups the busiest operations under each app, the apps in the order of the range', () => {
	const groups = groupsAt(board, 30)
	assert.deepStrictEqual(
		Array.map(groups, group => group.app),
		[stash, gateway]
	)
	assert.deepStrictEqual(
		Array.map(groups, group => Array.map(group.rows, row => row.name)),
		[['read'], ['discover']]
	)
	assert.strictEqual(groups[0]?.runs, 40)
	assert.strictEqual(groupsAt(board, 0)[0]?.runs, 0)
	assert.deepStrictEqual(
		Array.map(groupsAt(board, 0), group => group.app),
		[stash, gateway]
	)
})
