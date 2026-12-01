import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, pipe} from 'effect'

import type {AppHour} from './contract.ts'
import {cpuPercentOf, processRows, summary} from './screen.ts'
import {processKey} from './shared.ts'

import {InventoryItem, ItemId, Process, UnitId} from '#inventory/contract.ts'

const MIB = 1024 ** 2

it('uses the chart window for the note and preserves a nonzero CPU reading under a tenth of a percent', () => {
	assert.strictEqual(cpuPercentOf(0), '0%')
	assert.strictEqual(cpuPercentOf(0.014), '0.014%')
	assert.strictEqual(
		summary(
			[
				{from: DateTime.makeUnsafe(0), time: DateTime.makeUnsafe(1000), value: Option.some(99)},
				{from: DateTime.makeUnsafe(1000), time: DateTime.makeUnsafe(3000), value: Option.some(0.014)},
				{from: DateTime.makeUnsafe(3000), time: DateTime.makeUnsafe(4000), value: Option.none()}
			],
			DateTime.makeUnsafe(3_602_000),
			Duration.hours(1)
		),
		'peak 0.014% · mean 0.014%'
	)
})

const now = DateTime.makeUnsafe(5_000_000)
const service = InventoryItem.make({
	detail: '',
	id: ItemId.make('user:proof.service'),
	kind: 'service',
	name: UnitId.make('proof.service'),
	state: 'running',
	url: Option.none()
})
function process(name: string, pid: number, parent: number, memory: number, cpu?: number) {
	return Schema.decodeSync(Process)({
		...(cpu !== undefined && {cpu}),
		label: {detail: '', name},
		memory: memory * MIB,
		name,
		parent,
		pid
	})
}
function history(processes: AppHour['processes']) {
	return {
		processError: Option.none(),
		processes,
		restartError: Option.none(),
		restarts: [],
		time: now
	} satisfies AppHour
}
function track(name: string, ...ago: number[]) {
	const label = {detail: '', name}
	return {
		key: processKey(label),
		label,
		samples: Array.map(ago, offset => ({
			cpu: Option.some(17),
			memory: 7 * MIB,
			time: DateTime.subtract(now, {seconds: offset})
		}))
	}
}

it('keeps live siblings under their own parent without attributing executable history to one instance', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some([
				process('supervisor', 71_001, 2, 45, 28),
				process('worker', 71_002, 71_001, 30, 12),
				process('queue', 71_003, 71_001, 20, 7),
				process('node', 71_004, 71_002, 12, 4),
				process('node', 71_005, 71_003, 15, 5),
				process('orphan', 71_006, 99_999, 10)
			])
		},
		now,
		history([track('node', 100, 95)])
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.label, row.depth, row.cpu, row.memory]),
		[
			['supervisor', 0, '28%', '45 MiB'],
			['worker', 1, '12%', '30 MiB'],
			['node', 2, '4%', '12 MiB'],
			['queue', 1, '7%', '20 MiB'],
			['node', 2, '5%', '15 MiB'],
			['orphan', 0, '—', '10 MiB'],
			['node', 0, '9%', '27 MiB']
		]
	)
	assert.isUndefined(rows[2]?.readings)
	assert.isUndefined(rows[4]?.readings)
	assert.lengthOf(rows[6]?.readings ?? [], 2)
	assert.lengthOf(
		pipe(
			rows,
			Array.map(row => row.key),
			Array.dedupe
		),
		rows.length
	)
})

it('keeps stopped roles unindented with their last readings and gaps, omitting older-only tracks', () => {
	const rows = processRows(service, now, history([track('retired', 240, 235, 60), track('older', 3610)]))
	assert.lengthOf(rows, 1)
	const row = pipe(rows, Array.head, Option.getOrThrow)
	assert.deepStrictEqual([row.label, row.depth, row.cpu, row.memory], ['retired', 0, '17%', '7 MiB'])
	assert.match(row.line, /^Last measured at /u)
	assert.deepStrictEqual(
		Array.map(
			row.readings ?? [],
			reading => DateTime.toEpochMillis(reading.time) - DateTime.toEpochMillis(reading.from)
		),
		[5000, 5000, 5000]
	)
	assert.isEmpty(processRows(service, now))
})
