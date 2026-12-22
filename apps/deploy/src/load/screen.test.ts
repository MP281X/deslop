import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Record} from 'effect'

import type {Range} from '@deslop/components/range'

import {loadChart, sparkOf} from './screen.ts'

import type {Metric} from '#home/screen.ts'
import {AppId} from '#inventory/contract.ts'
import {boardOf} from '#machine/screen.ts'
import {AppUse, HistoryPoint, MachineHistory} from '#metrics/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-22T12:00:00Z')
const TRIPS = AppId.make('service:user:deslop-trips.service')

function chartOf(
	metric: Metric,
	memory: number,
	options: {readonly restarts?: readonly DateTime.Utc[]; readonly span?: Range} = {}
) {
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
			options.span ?? '1h'
		),
		{
			app: Option.some({id: TRIPS, metric}),
			machine: {diskTotal: 0, memoryTotal: 94e9},
			metric,
			restarts: options.restarts ?? [],
			state: 'read'
		}
	)
}

it('draws an app’s memory alone, in bytes up to a round step above its peak and never under 256 MB', () => {
	assert.deepStrictEqual(
		Array.map([0, 74e6, 256e6, 1.9e9, 40e9, 1.234e12], memory => {
			const chart = chartOf('memory', memory)
			return [chart.scaled(chart.top), chart.spoken]
		}),
		[
			['256\u00a0MB', 'Peak 0\u00a0MB'],
			['256\u00a0MB', 'Peak 74\u00a0MB'],
			['500\u00a0MB', 'Peak 256\u00a0MB'],
			['2.0\u00a0GB', 'Peak 1.9\u00a0GB'],
			['50.0\u00a0GB', 'Peak 40.0\u00a0GB'],
			['2\u00a0TB', 'Peak 1.2\u00a0TB']
		]
	)
	assert.isTrue(Option.isNone(chartOf('memory', 74e6).whole))
})

it('draws an app’s CPU before the machine’s, as a share of it', () => {
	const chart = chartOf('cpu', 74e6)
	assert.deepStrictEqual(
		[chart.scaled(chart.top), chart.spoken, Option.isSome(chart.whole)],
		['100\u00a0%', 'Peak 3\u00a0%', true]
	)
})

it('begins an app’s line again in the slot it came back in, once for restarts that share one, and counts them all', () => {
	const restarts = Array.map(
		['2026-12-22T10:59:00Z', '2026-12-22T11:30:20Z', '2026-12-22T11:30:50Z', '2026-12-22T12:00:00Z'],
		at => DateTime.makeUnsafe(at)
	)
	const hour = chartOf('memory', 74e6, {restarts, span: '1h'})
	assert.deepStrictEqual([hour.starts, hour.spoken], [[30, 59], 'Peak 74\u00a0MB, 3 restarts'])
	const month = chartOf('cpu', 74e6, {restarts, span: '30d'})
	assert.deepStrictEqual([month.starts, month.spoken], [[], 'Peak 3\u00a0%'])
})

it('leaves a row’s line open where nothing was read, and draws none for a row never read', () => {
	assert.deepStrictEqual(
		sparkOf([Option.some(30), Option.none(), Option.some(90)]),
		Option.some([Option.some(0.5), Option.none(), Option.some(1)])
	)
	assert.isTrue(Option.isNone(sparkOf([Option.none()])))
})
