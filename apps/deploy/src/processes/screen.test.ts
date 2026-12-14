import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashSet, Option, Schema, Struct} from 'effect'

import {processRows} from './screen.ts'

import {InventoryItem, ItemId, Process, ProcessLabel, UnitId} from '#inventory/contract.ts'
import {AppHour, ProcessHistory, ProcessUsage} from '#metrics/contract.ts'
import {processKey} from '#metrics/shared.ts'

const MB = 1e6
const now = DateTime.makeUnsafe(900_000_000)
const service = InventoryItem.make({
	detail: '',
	id: ItemId.make('user:proof.service'),
	kind: 'service',
	name: UnitId.make('proof.service'),
	running: true,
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

it('lists each executable once under its parent line with what its instances hold themselves, heaviest first', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some([
				process('supervisor', 1, 0, 45),
				process('node', 2, 1, 30),
				process('node', 3, 1, 25),
				process('queue', 4, 1, 20)
			])
		},
		now,
		Option.some(hour([track('node', 99, 60)]))
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.count, row.depth, row.memory]),
		[
			['supervisor', 1, 0, Option.some(45 * MB)],
			['node', 2, 1, Option.some(55 * MB)],
			['queue', 1, 1, Option.some(20 * MB)]
		]
	)
})

it('adds what stopped in the last hour after the live processes, marked stopped, and leaves out older ones', () => {
	const rows = processRows(
		{...service, processes: Option.some([process('server', 1, 0, 10)])},
		now,
		Option.some(hour([track('retired', 7, 240, 60), track('older', 900, 3610)]))
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.stopped]),
		[
			['server', false],
			['retired', true]
		]
	)
	assert.isEmpty(processRows(service, now, Option.none()))
})

it('keeps a child of its parent line’s own executable in that line', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some([process('node', 1, 0, 100), process('node', 2, 1, 50), process('ss', 3, 2, 1)])
		},
		now,
		Option.none()
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.count, row.depth]),
		[
			['node', 2, 0],
			['ss', 1, 1]
		]
	)
})

it('keys a line by its path, so one executable under two parents is two lines', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some([
				process('init', 1, 0, 1),
				process('shell', 2, 1, 1),
				process('bash', 3, 2, 1),
				process('tmux', 4, 1, 1),
				process('bash', 5, 4, 1)
			])
		},
		now,
		Option.none()
	)
	assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(rows, Struct.get('key')))), rows.length)
})
