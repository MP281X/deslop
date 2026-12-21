import {assert, it} from '@effect/vitest'

import {Duration, Option} from 'effect'

import {History, HistoryApp, HistoryOperation, HistorySlot} from './contract.ts'
import {heatOf} from './shared.ts'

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

it('shows only the chosen app and flags slow slots against their own baseline', () => {
	const app = AppName.make('stash')
	const history = History.make({
		apps: [
			HistoryApp.make({
				name: app,
				operations: [operation('read', 2000, Option.some(Duration.millis(100)))],
				slots: [],
				state: 'slow'
			}),
			HistoryApp.make({
				name: AppName.make('trips'),
				operations: [operation('load', 3000, Option.none())],
				slots: [],
				state: 'healthy'
			})
		],
		first: FIRST,
		slot: 60_000
	})
	assert.deepStrictEqual(heatOf(history, Option.some(app)).bars, [{at: 8, height: 1, ms: 2000, tone: 'warning'}])
	assert.deepStrictEqual(heatOf(history, Option.some(AppName.make('quiet'))).bars, [])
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
	assert.deepStrictEqual(heatOf(history).bars, [{at: 8, height: 1, ms: 700, tone: 'error'}])
})
