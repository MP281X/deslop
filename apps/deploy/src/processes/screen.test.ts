import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

import {processRows, processRowsBetween} from './screen.ts'

import {InventoryItem, ItemId, Process, ProcessLabel, UnitId} from '#inventory/contract.ts'
import {AppHour, ProcessHistory, ProcessUsage} from '#metrics/contract.ts'
import {processKey, processTrackUsage} from '#metrics/shared.ts'

const MB = 1e6
const now = DateTime.makeUnsafe(900_000_000)
const service = InventoryItem.make({
	detail: '',
	id: ItemId.make('user:proof.service'),
	kind: 'service',
	name: UnitId.make('proof.service'),
	state: 'running',
	url: Option.none()
})

function process(name: string, pid: number, parent: number, memory: number) {
	return Schema.decodeSync(Process)({label: {detail: '', name}, memory: memory * MB, name, parent, pid})
}

function track(name: string, memory: number, ...secondsAgo: readonly number[]) {
	const label = ProcessLabel.make({detail: '', name})
	return ProcessHistory.make({
		key: processKey(label),
		label,
		samples: Array.map(secondsAgo, ago =>
			ProcessUsage.make({cpu: Option.some(1), memory: memory * MB, time: DateTime.subtract(now, {seconds: ago})})
		)
	})
}

function hour(processes: AppHour['processes']) {
	return AppHour.make({
		processError: Option.none(),
		processes,
		restartError: Option.none(),
		restartPending: false,
		restarts: [],
		time: now
	})
}

it('lists each executable once with what its live instances hold together, heaviest first', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some(
				processTrackUsage([
					process('supervisor', 1, 0, 45),
					process('node', 2, 1, 30),
					process('node', 3, 1, 25),
					process('queue', 4, 1, 20)
				])
			)
		},
		now,
		Option.some(hour([track('node', 99, 60)]))
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.value]),
		[
			['Node.js', '— · 55\u00a0MB'],
			['supervisor', '— · 45\u00a0MB'],
			['queue', '— · 20\u00a0MB']
		]
	)
})

it('adds what stopped in the last hour after the live processes, marked stopped, and leaves out older ones', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some(processTrackUsage([process('server', 1, 0, 10)])),
			processesAt: Option.some(now)
		},
		now,
		Option.some(hour([track('retired', 7, 240, 60), track('older', 900, 3610)]))
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.value]),
		[
			['server', '— · 10\u00a0MB'],
			['retired', 'Stopped']
		]
	)
	assert.isEmpty(processRows(service, now, Option.none()))
})

// One executable's readings at the given seconds before now, each with its CPU (none for an unread one) and memory.
function readings(name: string, ...points: readonly (readonly [number, Option.Option<number>, number])[]) {
	const label = ProcessLabel.make({detail: '', name})
	return ProcessHistory.make({
		key: processKey(label),
		label,
		samples: Array.map(points, point =>
			ProcessUsage.make({cpu: point[1], memory: point[2] * MB, time: DateTime.subtract(now, {seconds: point[0]})})
		)
	})
}

const minuteAgo = {end: DateTime.subtract(now, {seconds: 60}), start: DateTime.subtract(now, {seconds: 120})}

it('reads each executable as its mean over the picked span, not live, counting a reading that missed it as nothing', () => {
	const rows = processRowsBetween(
		hour([
			// Inside the span at 110, 90 and 60 seconds ago; the readings at 30 seconds ago and at the span's open start lie outside.
			readings(
				'server',
				[120, Option.some(90), 900],
				[110, Option.some(4), 100],
				[90, Option.some(2), 200],
				[60, Option.some(6), 300],
				[30, Option.some(50), 999]
			),
			// Read at only one of the span's three readings, its CPU unread then.
			readings('worker', [90, Option.none(), 30]),
			readings('later', [30, Option.some(1), 10])
		]),
		minuteAgo
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.value, row.stopped]),
		[
			['server', '4\u00a0% · 200\u00a0MB', false],
			['worker', '0\u00a0% · 10\u00a0MB', false]
		]
	)
})

it('reads nothing for a span the hour holds no readings in', () => {
	assert.isEmpty(processRowsBetween(hour([readings('server', [30, Option.some(1), 10])]), minuteAgo))
})

it('requires a successful scan after the last observation to infer an exit', () => {
	const history = Option.some(hour([track('node', 2, 3)]))
	const stale = {...service, processes: Option.some([]), processesAt: Option.some(DateTime.subtract(now, {seconds: 5}))}
	assert.isEmpty(processRows(stale, now, history))
	assert.isEmpty(processRows(service, now, history))
	assert.strictEqual(processRows({...stale, processesAt: Option.some(now)}, now, history)[0]?.value, 'Stopped')
})
