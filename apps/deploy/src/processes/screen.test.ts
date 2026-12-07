import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, pipe} from 'effect'

import {meterValues, processPlot, processReadout, processRows, stackGeometry, trendOf} from './screen.ts'

import {artwork} from '#inventory/artwork.gen.ts'
import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import {executableLabel} from '#inventory/labels.ts'
import {processKey} from '#metrics/shared.ts'

it('shows existing artwork only for exact executable names and no mark for an unidentified process', () => {
	const now = DateTime.makeUnsafe(900_000_000)
	const rows = processRows(
		InventoryItem.make({
			detail: '',
			id: ItemId.make('user:fixture.service'),
			kind: 'service',
			name: UnitId.make('fixture.service'),
			state: 'running',
			url: Option.none()
		}),
		now,
		Option.some({
			processError: Option.none(),
			processes: Array.map(
				[
					executableLabel(Option.some('/fixture/bin/node')),
					executableLabel(Option.some('/fixture/bin/t3code')),
					executableLabel(Option.some('/fixture/bin/node-helper')),
					executableLabel(Option.some('/fixture/bin/chrome-headless-shell')),
					executableLabel(Option.none()),
					{detail: '', name: ''}
				],
				label => ({key: processKey(label), label, samples: [{cpu: Option.some(3), memory: 25 * 1024 ** 2, time: now}]})
			),
			restartError: Option.none(),
			restarts: [],
			time: now
		})
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.mark]),
		[
			['node', {artwork: artwork.nodejs, pale: true}],
			['t3code', {artwork: artwork.t3Light, pale: true}],
			['node-helper', {artwork: undefined, pale: false}],
			['chrome-headless-shell', {artwork: undefined, pale: false}],
			['Process', undefined],
			['', undefined]
		]
	)
	assert.strictEqual(rows[0]?.cpu, '3%')
	assert.strictEqual(rows[0]?.memory, '25 MiB')
})

it('joins meters and process stacks on one hour without filling earlier process history from machine rows', () => {
	const now = DateTime.makeUnsafe(900_000_000)
	const prior = DateTime.subtractDuration(now, Duration.days(2))
	const at = DateTime.subtractDuration(now, Duration.seconds(5))
	const plot = processPlot({
		history: {
			processError: Option.none(),
			processes: [
				{
					key: 'fixture-worker',
					label: {detail: '', name: 'fixture-worker'},
					samples: [
						{cpu: Option.some(99), memory: 25 * 1024 ** 2, time: prior},
						{cpu: Option.none(), memory: 25 * 1024 ** 2, time: at}
					]
				}
			],
			restartError: Option.none(),
			restarts: [],
			time: now
		},
		now
	})
	const selected = processReadout(plot, Option.none())
	assert.strictEqual(plot.end - plot.start, Duration.toMillis(Duration.hours(1)))
	assert.deepStrictEqual(selected.values, ['25 MiB', '—'])
	assert.strictEqual(selected.at, DateTime.toEpochMillis(at))
	assert.strictEqual(meterValues(selected, 'fixture-worker', {cpu: 100, memory: 25 * 1024 ** 2}).cpu.text, '—')
	const older = processReadout(
		plot,
		Option.some((DateTime.toEpochMillis(prior) - 500 - plot.start) / (plot.end - plot.start))
	)
	assert.deepStrictEqual(older.values, ['—', '—'])
	assert.isEmpty(plot.columns[1]?.spans ?? [])
	assert.isAbove(stackGeometry(pipe(plot.columns, Array.head, Option.getOrThrow), plot)[0]?.left ?? 0, 98)
})

it('charts only the process picked in the tree, while every row keeps its own reading', () => {
	const now = DateTime.makeUnsafe(900_000_000)
	const at = DateTime.subtractDuration(now, Duration.seconds(5))
	function track(name: string, memory: number) {
		return {
			key: name,
			label: {detail: '', name},
			samples: [{cpu: Option.some(memory), memory: memory * 1024 ** 2, time: at}]
		}
	}
	const history = {
		processError: Option.none(),
		processes: [track('server', 40), track('worker', 10)],
		restartError: Option.none(),
		restarts: [],
		time: now
	}
	const whole = processPlot({history, now})
	assert.deepStrictEqual(processReadout(whole, Option.none()).values, ['50 MiB', '50%'])
	assert.strictEqual(whole.title, 'Process readings')
	const picked = processPlot({focus: 'worker', history, now})
	const read = processReadout(picked, Option.none())
	assert.deepStrictEqual(read.values, ['10 MiB', '10%'])
	assert.deepStrictEqual(picked.legend, ['worker'])
	assert.strictEqual(picked.title, 'worker')
	assert.strictEqual(meterValues(read, 'server', {cpu: 100, memory: 40 * 1024 ** 2}).memory.text, '40 MiB')
})

function reading(now: DateTime.Utc, minutesAgo: number, value: Option.Option<number>) {
	const time = DateTime.subtractDuration(now, Duration.minutes(minutesAgo))
	return {from: DateTime.subtractDuration(time, Duration.minutes(1)), time, value}
}

function hour(now: DateTime.Utc, processError: Option.Option<string>, restarts: readonly DateTime.Utc[]) {
	return {processError, processes: [], restartError: Option.none<string>(), restarts, time: now}
}

it('says what the last hour of a process holds, or why it holds nothing, and counts the restarts', () => {
	const now = DateTime.makeUnsafe(900_000_000)
	const healthy = hour(now, Option.none(), [])
	assert.strictEqual(trendOf(now, Option.some(healthy), Option.none()).label, 'History grouped by executable')
	assert.strictEqual(
		trendOf(now, Option.some(healthy), Option.some([reading(now, 5, Option.some(2))])).label,
		'CPU history · Last hour'
	)
	assert.strictEqual(
		trendOf(now, Option.some(healthy), Option.some([reading(now, 5, Option.none())])).label,
		'No CPU readings in the last hour'
	)
	assert.strictEqual(
		trendOf(now, Option.some(hour(now, Option.some('unreadable'), [])), Option.some([])).label,
		'CPU history unavailable'
	)
	const restarted = hour(now, Option.none(), [
		reading(now, 10, Option.none()).time,
		reading(now, 20, Option.none()).time
	])
	assert.strictEqual(
		trendOf(now, Option.some(restarted), Option.some([reading(now, 5, Option.some(2))])).label,
		'CPU history · Last hour · 2 service restarts'
	)
	assert.strictEqual(trendOf(now, Option.some(restarted), Option.none()).restarts.length, 0)
	assert.strictEqual(trendOf(now, Option.some(restarted), Option.some([])).restarts.length, 2)
})
