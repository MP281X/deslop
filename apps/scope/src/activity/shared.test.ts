import {assert, it} from '@effect/vitest'

import {Array, Duration, Option} from 'effect'

import {Hour, HourApp, HourOperation, HourSlot} from './contract.ts'
import {overviewAppHistories} from './shared.ts'

import {AppName} from '#telemetry/contract.ts'

const FIRST = 29_000_000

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
	const overview = overviewAppHistories(hour)
	assert.strictEqual(overview.midpoint, '500\u00a0ms')
	assert.deepStrictEqual(
		Array.map(overview.rows, row => [row.app, row.bars]),
		[
			['stash', [{at: 8, base: 1, excess: 0}]],
			['quiet', []]
		]
	)
})
