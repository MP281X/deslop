import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

import {processRows} from './screen.ts'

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

it('requires a successful scan after the last observation to infer an exit', () => {
	const history = Option.some(hour([track('node', 2, 3)]))
	const stale = {...service, processes: Option.some([]), processesAt: Option.some(DateTime.subtract(now, {seconds: 5}))}
	assert.isEmpty(processRows(stale, now, history))
	assert.isEmpty(processRows(service, now, history))
	assert.strictEqual(processRows({...stale, processesAt: Option.some(now)}, now, history)[0]?.value, 'Stopped')
})
