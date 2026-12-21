import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import {
	capacityAxis,
	heatOf,
	heatOrder,
	heatTier,
	hourOf,
	inventoryHistory,
	peakSlot,
	peakTone,
	processPeaks,
	restartMark,
	restartTrack,
	subtree,
	toggleRoot,
	trackAxis,
	trackOf
} from './screen.ts'

import {InventoryItem, ItemId, ProcessLabel, ProcessTrack, UnitId} from '#inventory/contract.ts'
import {boardOf} from '#machine/screen.ts'
import {AppHour, ProcessHistory, ProcessUsage} from '#metrics/contract.ts'

function sample(ms: number, cpu: number) {
	return ProcessUsage.make({cpu: Option.some(cpu), memory: 100 - cpu, time: DateTime.makeUnsafe(ms)})
}

it('retains a transient peak and gaps, clipping both ends to the board', () => {
	const time = DateTime.makeUnsafe(3_600_000 + 30_000)
	const board = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '1h')
	const points = processPeaks(
		board,
		ProcessHistory.make({
			key: 'worker',
			label: ProcessLabel.make({detail: '', name: 'worker'}),
			samples: [sample(30_000, 98), sample(35_000, 12), sample(60_000, 86), sample(3_630_000, 6), sample(3_660_001, 80)]
		})
	)
	assert.deepEqual(points.cpu[0], Option.some(86))
	assert.deepEqual(points.memory[0], Option.some(88))
	assert.deepEqual(points.cpu[1], Option.none())
	assert.deepEqual(points.cpu[59], Option.some(6))
	// The running minute's peak rose since the board was read.
	const risen = ProcessHistory.make({
		key: 'worker',
		label: ProcessLabel.make({detail: '', name: 'worker'}),
		samples: [sample(3_659_000, 93)]
	})
	assert.deepEqual(processPeaks(board, risen).cpu[59], Option.some(93))
})

it("draws a process's last hour on an hour board over a longer range, and keeps no slot in the future", () => {
	const time = DateTime.makeUnsafe('2026-12-18T14:40:00Z')
	const week = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '7d')
	const hour = hourOf(week)
	assert.strictEqual(hour.range, '1h')
	assert.strictEqual(hour.slot, 60_000)
	assert.strictEqual(hourOf(week), hour)
	assert.strictEqual(hourOf(hour), hour)
	// The newest slot starts before now.
	assert.isAtMost((week.first + 59) * week.slot, DateTime.toEpochMillis(time))
	const points = processPeaks(
		hourOf(week),
		ProcessHistory.make({
			key: 'worker',
			label: ProcessLabel.make({detail: '', name: 'worker'}),
			samples: [sample(DateTime.toEpochMillis(time) - 30 * 60_000, 40), sample(DateTime.toEpochMillis(time), 7)]
		})
	)
	assert.deepEqual(points.cpu[29], Option.some(40))
	assert.deepEqual(points.cpu[59], Option.some(7))
})

it('locates peaks against capacity without turning gaps into readings', () => {
	const values = [Option.none(), Option.some(9), Option.some(1)]
	assert.deepStrictEqual(peakSlot(values, 12), Option.some({fraction: 0.75, index: 1, value: 9}))
	assert.deepStrictEqual(peakSlot(values, 0), Option.none())
	assert.deepStrictEqual(peakSlot([Option.none()], 12), Option.none())
	assert.strictEqual(peakTone(0.75), 'warning')
	assert.strictEqual(peakTone(0.9), 'error')
})

it('opens a whole workload or a detail root, keeping live and sampled descendants together', () => {
	const time = DateTime.makeUnsafe(3_600_000)
	const board = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '1h')
	const label = ProcessLabel.make({detail: '', name: 'node'})
	const parent = ProcessTrack.make({cpu: Option.none(), key: 'executable:instance:a', label, memory: 10})
	const child = ProcessTrack.make({
		cpu: Option.none(),
		key: 'executable:instance:b',
		label,
		memory: 10,
		parentKey: Option.some(parent.key)
	})
	const grandchild = ProcessTrack.make({
		cpu: Option.none(),
		key: 'executable:instance:c',
		label,
		memory: 10,
		parentKey: Option.some(child.key)
	})
	const item = InventoryItem.make({
		detail: '',
		id: ItemId.make('user:deslop-proof.service'),
		kind: 'service',
		name: UnitId.make('deslop-proof.service'),
		owned: Option.some(true),
		processes: Option.some([parent, child, grandchild]),
		scope: Option.some('user'),
		state: 'active',
		url: Option.none()
	})
	const hour = AppHour.make({
		processError: Option.none(),
		processes: [
			ProcessHistory.make({key: 'executable:node', label, samples: [sample(3_600_000, 9)]}),
			ProcessHistory.make({key: parent.key, label, samples: [sample(3_600_000, 5)]}),
			ProcessHistory.make({key: child.key, label, parentKey: child.parentKey, samples: [sample(3_540_000, 3)]})
		],
		restartError: Option.none(),
		restartPending: false,
		restarts: [],
		time
	})
	const processesAt = Option.some(time)
	const first = inventoryHistory(item, Option.some(DateTime.subtract(time, {minutes: 2})), Option.none())
	const history = inventoryHistory(item, processesAt, first)
	const state = {expanded: [], processesAt, sort: Option.none(), track: () => Option.some(AsyncResult.success(hour))}
	const closed = subtree(board, item, state)
	assert.isTrue(closed.hasChildren)
	assert.isFalse(closed.expanded)
	assert.isEmpty(closed.rows)
	const expanded = toggleRoot(state.expanded, closed.id)
	const observed = subtree(board, item, {...state, expanded, track: () => history})
	assert.deepStrictEqual(observed.rows[0]?.row.memory[57], Option.some(10))
	assert.deepStrictEqual(observed.rows[0]?.row.memory[58], Option.none())
	assert.deepStrictEqual(observed.rows[0]?.row.memory[59], Option.some(10))
	const open = subtree(board, item, {...state, expanded})
	assert.deepStrictEqual(
		Array.map(open.rows, entry => [entry.row.key, entry.depth]),
		[
			[parent.key, 1],
			[child.key, 2],
			[grandchild.key, 3]
		]
	)
	assert.deepStrictEqual(open.rows[0]?.row.cpu[59], Option.some(5))
	assert.deepStrictEqual(open.rows[1]?.row.cpu[58], Option.some(3))
	// Its first sample is still to come, and the list's own reading of it may be old.
	assert.isTrue(Array.every(open.rows[2]?.row.memory ?? [], Option.isNone))
	assert.isTrue(Array.every(open.rows, entry => Option.isNone(entry.toggle)))
	assert.isEmpty(subtree(board, item, {...state, expanded: toggleRoot(expanded, closed.id)}).rows)
	const detail = subtree(board, item, {...state, expanded}, {detail: true})
	assert.lengthOf(detail.rows, 1)
	const key = Option.getOrThrow(detail.rows[0]?.toggle ?? Option.none())
	const branch = subtree(board, item, {...state, expanded: toggleRoot(expanded, key)}, {detail: true})
	assert.deepStrictEqual(
		Array.map(branch.rows, entry => [entry.depth, Option.isSome(entry.toggle)]),
		[
			[0, true],
			[1, false],
			[2, false]
		]
	)
	assert.isFalse(subtree(board, {...item, processes: Option.some([])}, {...state, track: Option.none}).hasChildren)
})

it('labels the boundaries of end-stamped minutes, leaving missing slots blank and capping high readings', () => {
	const time = DateTime.makeUnsafe(3_600_000)
	const board = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '1h')
	assert.deepStrictEqual(
		capacityAxis(board),
		Array.map([0, 1_800_000, 3_600_000], ms => inZone(DateTime.makeUnsafe(ms), 'minute'))
	)
	assert.deepStrictEqual(trackAxis(board, {stale: false}), ['−1h', 'Now'])
	assert.deepStrictEqual(
		trackAxis(board, {stale: true}),
		Array.map([0, 3_600_000], ms => inZone(DateTime.makeUnsafe(ms), 'minute'))
	)
	const cpu = trackOf(
		{capacity: 100, metric: 'cpu', points: [Option.some(0), Option.none(), Option.some(50), Option.some(105)]},
		{note: 'reading', service: false}
	)
	// A slot not read leaves a gap; a reading over capacity stays on the track's top.
	assert.deepStrictEqual(cpu.points, [
		{x: 0, y: 0},
		{x: 2, y: 0.5},
		{x: 3, y: 1}
	])
	assert.deepStrictEqual(cpu.peak, Option.some({x: 3, y: 1}))
	assert.strictEqual(cpu.tone, 'error')
	// The host strip heads RAM with its peak as a share of capacity; a calm one takes no ink.
	const memory = trackOf(
		{capacity: 64, metric: 'memory', points: [Option.some(8), Option.some(16)]},
		{note: 'share', service: false}
	)
	assert.strictEqual(memory.note, 'peak 25\u00a0%')
	assert.strictEqual(memory.tone, undefined)
	// A service's CPU needs a look from a spike, as its ranked row does, long before the machine is full.
	const service = trackOf(
		{capacity: 100, metric: 'cpu', points: [Option.some(4), Option.some(12)]},
		{note: 'reading', service: true}
	)
	assert.strictEqual(service.tone, 'warning')
	assert.strictEqual(
		trackOf({capacity: 100, metric: 'cpu', points: [Option.none()]}, {note: 'share', service: false}).note,
		'—'
	)
})

it('plots restarts where their minute’s readings are, over the hour they are read for', () => {
	const time = DateTime.makeUnsafe(24 * 3_600_000)
	const hour = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '1h')
	// Half a minute into the board's tenth minute sits on that minute's reading; the hour's start is the board's left edge.
	const restarts = restartTrack(hour, {
		at: [DateTime.makeUnsafe(23 * 3_600_000 + 9.5 * 60_000), DateTime.makeUnsafe(24 * 3_600_000 - 30_000)],
		pending: false
	})
	assert.deepStrictEqual(restarts.at, [9, 59])
	assert.strictEqual(restarts.from, -0.5)
	assert.strictEqual(restarts.note, '2 in 1h')
	assert.strictEqual(restarts.tone, 'error')
	// Over a day the hour they are read for is the board's right end.
	const day = boardOf({disks: [], error: Option.none(), points: [], stale: false, time}, '24h')
	assert.strictEqual(restartTrack(day, {at: [], pending: false}).from, 57)
	assert.strictEqual(restartTrack(day, {at: [time], pending: false}).note, '1 in latest 1h only')
	// Over ten minutes a restart before the span is excluded, and the hairline ends at now inside the newest slot.
	const tail = boardOf(
		{disks: [], error: Option.none(), points: [], stale: false, time: DateTime.makeUnsafe(24 * 3_600_000 + 5000)},
		'10m'
	)
	const recent = restartTrack(tail, {
		at: [DateTime.makeUnsafe(23.5 * 3_600_000), DateTime.makeUnsafe(24 * 3_600_000)],
		pending: false
	})
	assert.deepStrictEqual(recent.at, [58.5])
	assert.strictEqual(recent.note, '1 in 10m')
	assert.strictEqual(recent.to, 59)
	// A lone restart, such as an update, takes no ink.
	const once = restartTrack(hour, {at: [DateTime.makeUnsafe(23.5 * 3_600_000)], pending: false})
	assert.strictEqual(once.tone, undefined)
	assert.strictEqual(restartTrack(hour, {at: [], pending: true}).note, 'Reading…')
})

function heatRow(restarts: number, tone: State, cpu: number) {
	const tier = heatTier({restarts, status: {tone}}, Option.some(cpu))
	return {heat: heatOf(tier), load: cpu, restarts, tier}
}

it('ranks trouble first by restarts, then a spike, then repeated restarts, then the rest by load', () => {
	const failed = heatRow(0, 'error', 0)
	const looping = heatRow(5, 'error', 0)
	const spiking = heatRow(0, 'healthy', 42)
	// A crash loop between its runs stays above calm services, however low its CPU.
	const flapping = heatRow(9, 'healthy', 0)
	const redeployed = heatRow(3, 'healthy', 0.2)
	const busy = heatRow(1, 'healthy', 3)
	const idle = heatRow(0, 'healthy', 0.1)
	assert.deepStrictEqual(Array.sort([idle, busy, redeployed, flapping, spiking, failed, looping], heatOrder), [
		looping,
		failed,
		spiking,
		flapping,
		redeployed,
		busy,
		idle
	])
	assert.strictEqual(flapping.heat, 'warning')
	assert.strictEqual(spiking.heat, 'warning')
	assert.strictEqual(busy.heat, 'calm')
	// A lone restart, such as an update, is no trouble.
	assert.strictEqual(restartMark(1), undefined)
	assert.strictEqual(restartMark(5), '↻5')
})
