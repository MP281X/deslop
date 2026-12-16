import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Struct} from 'effect'

import {Hour, HourApp, HourOperation, HourSlot, MINUTE} from './contract.ts'
import {appOperationHistories, replayFirst, overviewAppHistories} from './shared.ts'

import {AppName} from '#telemetry/contract.ts'

const FIRST = 29_000_000
function at(minute: number) {
	return DateTime.makeUnsafe(minute * MINUTE)
}

function operation(name: string, duration: number, usualMs: Option.Option<Duration.Duration>) {
	const durationMs = Duration.millis(duration)
	return HourOperation.make({
		count: 1,
		failures: 0,
		name,
		runtime: 'server',
		slots: [HourSlot.make({at: FIRST + 8, durationMs, failures: 0, runs: 1})],
		state: 'healthy',
		usualMs
	})
}

it('compares durations on one scale and caps only the part above that operation’s usual duration', () => {
	const app = AppName.make('stash')
	const hour = Hour.make({
		apps: [
			HourApp.make({name: AppName.make('quiet'), operations: [], slots: [], state: 'quiet'}),
			HourApp.make({
				name: app,
				operations: [
					operation('transcribe', 1000, Option.some(Duration.millis(1000))),
					operation('read', 500, Option.some(Duration.millis(250))),
					operation('load', 125, Option.none())
				],
				slots: [],
				state: 'healthy'
			})
		],
		first: FIRST
	})
	const history = appOperationHistories(hour, app)
	assert.strictEqual(history.midpoint, '500\u00a0ms')
	assert.deepStrictEqual(Array.map(history.rows, Struct.get('bars')), [
		[{at: 8, base: 1, excess: 0}],
		[{at: 8, base: 0.25, excess: 0.25}],
		[{at: 8, base: 0.125, excess: 0}]
	])
	const overview = overviewAppHistories(hour)
	assert.deepStrictEqual(overview.axis, history.axis)
	assert.deepStrictEqual(
		Array.map(overview.rows, row => [row.app, row.bars]),
		[
			['stash', [{at: 8, base: 1, excess: 0}]],
			['quiet', []]
		]
	)
})

it('replays the hour around a short incident and the start of a long one, never past now', () => {
	const now = at(FIRST + 1000)
	assert.strictEqual(replayFirst({end: at(FIRST + 20), start: at(FIRST + 10)}, now), FIRST + 15 - 30)
	assert.strictEqual(replayFirst({end: at(FIRST + 200), start: at(FIRST + 10)}, now), FIRST + 10 - 15)
	assert.strictEqual(replayFirst({end: at(FIRST + 1000), start: at(FIRST + 995)}, now), FIRST + 1000 - 59)
})

it('fits the midpoint to the selected app independently of longer operations elsewhere', () => {
	const quick = AppName.make('quick')
	const slow = AppName.make('slow')
	const hour = Hour.make({
		apps: [
			HourApp.make({name: quick, operations: [operation('read', 128, Option.none())], slots: [], state: 'healthy'}),
			HourApp.make({
				name: slow,
				operations: [operation('transcribe', 9110, Option.none())],
				slots: [],
				state: 'healthy'
			})
		],
		first: FIRST
	})
	const history = appOperationHistories(hour, quick)
	assert.strictEqual(history.midpoint, '70\u00a0ms')
	assert.deepStrictEqual(Array.map(history.rows, Struct.get('bars')), [[{at: 8, base: 128 / 140, excess: 0}]])
	assert.strictEqual(appOperationHistories(hour, slow).midpoint, '5\u00a0s')
	assert.strictEqual(overviewAppHistories(hour).midpoint, '5\u00a0s')
})
