import {assert, it} from '@effect/vitest'

import {Array, Duration, Option} from 'effect'

import {History, HistoryApp, HistoryOperation, HistorySlot} from './contract.ts'
import {heatOf, overviewAppHistories} from './shared.ts'

import {AppName} from '#telemetry/contract.ts'

const FIRST = 29_000_000

function operation(name: string, duration: number, usualMs: Option.Option<Duration.Duration>) {
	const durationMs = Duration.millis(duration)
	return HistoryOperation.make({
		count: 1,
		failures: 0,
		name,
		runtime: 'server',
		slots: [HistorySlot.make({at: FIRST + 8, durationMs, failures: 0, runs: 1})],
		state: 'healthy',
		usualMs
	})
}

it('compares durations on one scale and caps only the part above that operation’s usual duration', () => {
	const app = AppName.make('stash')
	const history = History.make({
		apps: [
			HistoryApp.make({name: AppName.make('quiet'), operations: [], slots: [], state: 'quiet'}),
			HistoryApp.make({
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
		first: FIRST,
		slot: 60_000
	})
	const overview = overviewAppHistories(history)
	assert.deepStrictEqual(
		Array.map(overview.rows, row => [row.app, row.bars]),
		[
			['stash', [{at: 8, base: 1, excess: 0}]],
			['quiet', []]
		]
	)
})

it('lights a slot for a fast failure while keeping the slower route’s p95', () => {
	const history = History.make({
		apps: [
			HistoryApp.make({
				name: AppName.make('stash'),
				operations: [
					operation('load', 700, Option.none()),
					HistoryOperation.make({
						count: 1,
						failures: 1,
						name: 'read',
						runtime: 'server',
						slots: [HistorySlot.make({at: FIRST + 8, durationMs: Duration.millis(20), failures: 1, runs: 1})],
						state: 'failing',
						usualMs: Option.none()
					})
				],
				slots: [],
				state: 'partial'
			})
		],
		first: FIRST,
		slot: 60_000
	})
	assert.deepStrictEqual(heatOf(history).bars, [{at: 8, base: 0, excess: 1}])
})
