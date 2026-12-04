import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, pipe} from 'effect'

import {meterValues, processPlot, processReadout, processRows, stackGeometry} from './screen.ts'

import {artwork} from '#inventory/artwork.gen.ts'
import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import {executableLabel} from '#inventory/labels.ts'
import {Sample} from '#metrics/contract.ts'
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
		{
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
		}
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
		app: 'fixture',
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
		machine: {
			disks: [{mount: '/', total: 1024, used: 512}],
			error: Option.none(),
			load: [],
			samples: [
				Sample.make({
					apps: Option.none(),
					appsCoverage: Duration.zero,
					cpu: Option.none(),
					cpuCoverage: Duration.zero,
					memoryCoverage: Duration.zero,
					memoryTotal: 0,
					memoryUsed: 0,
					since: prior,
					step: Duration.seconds(1),
					storageCoverage: Duration.seconds(1),
					storageUsed: Option.some(512),
					time: prior
				})
			],
			stale: false,
			time: now
		},
		name: 'worker',
		now,
		range: '7d',
		rows: []
	})
	const selected = processReadout(plot)
	assert.strictEqual(plot.end - plot.start, Duration.toMillis(Duration.hours(1)))
	assert.deepStrictEqual(selected.values, ['25 MiB', '—', '—'])
	assert.strictEqual(selected.at, DateTime.toEpochMillis(at))
	assert.strictEqual(meterValues(selected, 'fixture-worker', {cpu: 100, memory: 25 * 1024 ** 2}).cpu.text, '—')
	const older = processReadout(plot, (DateTime.toEpochMillis(prior) - 500 - plot.start) / (plot.end - plot.start))
	assert.deepStrictEqual(older.values, ['—', '—', '—'])
	assert.isEmpty(plot.columns[1]?.spans ?? [])
	assert.isAbove(stackGeometry(pipe(plot.columns, Array.head, Option.getOrThrow), plot)[0]?.left ?? 0, 98)
})
