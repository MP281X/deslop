import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Record} from 'effect'

import {loadChart} from './screen.ts'

import type {Metric} from '#home/screen.ts'
import {AppId} from '#inventory/contract.ts'
import {boardOf} from '#machine/screen.ts'
import {AppUse, HistoryPoint, MachineHistory} from '#metrics/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-22T12:00:00Z')
const TRIPS = AppId.make('service:user:deslop-trips.service')

function chartOf(metric: Metric, memory: number) {
	return loadChart(
		boardOf(
			MachineHistory.make({
				disks: [],
				error: Option.none(),
				points: [
					HistoryPoint.make({
						apps: Record.fromEntries([[TRIPS, AppUse.make({cpu: Option.some(3), memory})]]),
						cpu: Option.some(40),
						memory: Option.some(60e9),
						memoryTotal: 94e9,
						storage: Option.none(),
						time: NOW
					})
				],
				stale: false,
				time: NOW
			}),
			'1h'
		),
		{
			app: Option.some({id: TRIPS, metric}),
			machine: {diskTotal: 0, memoryTotal: 94e9},
			metric,
			restarts: [],
			state: 'read'
		}
	)
}

it('draws an app’s memory alone, in bytes up to a round step above its peak and never under 256 MB', () => {
	assert.deepStrictEqual(
		Array.map([0, 74e6, 256e6, 1.9e9, 40e9, 1.234e12], memory => {
			const chart = chartOf('memory', memory)
			return [chart.scaled(chart.top), chart.peak]
		}),
		[
			['256\u00a0MB', '0\u00a0MB'],
			['256\u00a0MB', '74\u00a0MB'],
			['500\u00a0MB', '256\u00a0MB'],
			['2.0\u00a0GB', '1.9\u00a0GB'],
			['50.0\u00a0GB', '40.0\u00a0GB'],
			['2\u00a0TB', '1.2\u00a0TB']
		]
	)
	assert.isTrue(Option.isNone(chartOf('memory', 74e6).whole))
})

it('draws an app’s CPU before the machine’s, as a share of it', () => {
	const chart = chartOf('cpu', 74e6)
	assert.deepStrictEqual(
		[chart.scaled(chart.top), chart.peak, Option.isSome(chart.whole)],
		['100\u00a0%', '3\u00a0%', true]
	)
})
