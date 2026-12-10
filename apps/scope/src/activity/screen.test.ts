import {assert, it} from '@effect/vitest'

import {Array, Duration, Function, Option, pipe} from 'effect'

import {Activity, SLOTS} from './contract.ts'
import {appColor, barsOf, boardOf, indexOf} from './screen.ts'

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

it('sums the apps at a moment', () => {
	assert.strictEqual(board.moments[30]?.runs, 50)
	assert.strictEqual(board.moments[30]?.failures, 5)
})

it('draws runs up and failures down in each app’s colour', () => {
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
})

it('gives each app one system colour, the same on a second look', () => {
	assert.strictEqual(appColor('dark', 'scope', []), '#ff9f0a')
	assert.strictEqual(
		appColor('dark', 'dualos-api', ['dualos-api', 'scope']),
		appColor('dark', 'dualos-api', ['dualos-api'])
	)
})

it('reads every app’s colour at 4.5:1, indigo included', () => {
	assert.strictEqual(appColor('dark', 'auth', []), '#7d7aff')
	assert.strictEqual(appColor('light', 'auth', []), '#3634a3')
})
