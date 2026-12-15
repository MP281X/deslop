import {assert, it} from '@effect/vitest'

import {Array, Duration, Option, Struct} from 'effect'

import {colors} from '@deslop/components/tokens'

import {ActivityOverview, Count, OperationCount, SLOTS} from './contract.ts'
import {boardOf, boardOfActivity, figuresAt} from './screen.ts'

import {AppName} from '#telemetry/contract.ts'

const FIRST = 1000
const stash = AppName.make('stash')
const gateway = AppName.make('gateway')

function count(at: number, runs: number, failures: number) {
	return Count.make({at: FIRST + at, failures, runs})
}

function timed(at: number, runs: number, failures: number, p95: number) {
	return OperationCount.make({at: FIRST + at, failures, p95Ms: Duration.millis(p95), runs})
}

const activity = ActivityOverview.make({
	apps: [
		{name: stash, slots: [count(10, 20, 0), count(30, 40, 4), count(59, 5, 0)]},
		{name: gateway, slots: [count(30, 10, 1)]}
	],
	first: FIRST,
	operations: [
		{app: stash, name: 'read', runtime: 'server', slots: [timed(10, 20, 0, 40), timed(30, 40, 4, 900)]},
		{app: gateway, name: 'discover', runtime: 'server', slots: [timed(30, 10, 1, 120)]}
	],
	slot: 1000
})
const board = boardOf(activity)

it('puts each slot at its index, the newest last, and leaves quiet slots empty', () => {
	assert.strictEqual(board.moments.length, SLOTS)
	assert.strictEqual(board.moments[10]?.runs, 20)
	assert.strictEqual(board.moments[59]?.runs, 5)
	assert.strictEqual(board.moments[0].runs, 0)
})

it('sums the apps at a moment', () => {
	assert.strictEqual(board.moments[30]?.runs, 50)
	assert.strictEqual(board.moments[30]?.failures, 5)
})

it("says a picked moment's runs, failures and p95 together, and the range's when none is picked", () => {
	const range = {failures: 4, p95: Duration.millis(700), runs: 60}
	assert.deepStrictEqual(figuresAt(Option.fromUndefinedOr(board.rows[0]), Option.some(30), range), {
		failures: 4,
		p95: Duration.millis(900),
		runs: 40
	})
	assert.deepStrictEqual(figuresAt(Option.fromUndefinedOr(board.rows[0]), Option.some(5), range), {
		failures: 0,
		p95: Duration.zero,
		runs: 0
	})
	assert.strictEqual(figuresAt(Option.fromUndefinedOr(board.rows[0]), Option.none(), range), range)
})

it('uses the same failure and run colours across services', () => {
	const chart = boardOfActivity(activity, 'web').bars
	for (const series of [chart.total, ...chart.rows]) {
		assert.deepStrictEqual(Array.dedupe(Array.map(series.down, Struct.get('color'))), [colors.error])
		assert.deepStrictEqual(Array.dedupe(Array.map(series.up, Struct.get('color'))), [colors.healthy])
	}
	assert.deepStrictEqual(Array.map(chart.total.down, Struct.get('x')), [30])
})

it('draws only passed runs in green, so a slot whose every run failed has no green bar', () => {
	const failing = ActivityOverview.make({
		apps: [{name: stash, slots: [count(10, 9, 9), count(20, 4, 1)]}],
		first: FIRST,
		operations: [{app: stash, name: 'sync', runtime: 'server', slots: [timed(10, 9, 9, 50), timed(20, 4, 1, 50)]}],
		slot: 1000
	})
	const chart = boardOfActivity(failing, 'dark').bars
	for (const series of [chart.total, ...chart.rows]) {
		assert.deepStrictEqual(Array.map(series.up, Struct.get('x')), [20])
		assert.deepStrictEqual(Array.map(series.down, Struct.get('x')), [10, 20])
	}
})
