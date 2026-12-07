import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, pipe} from 'effect'

import type {ReadingOptions} from '@deslop/components/chart'

import type {AppHour, AppSample, MachineHistory} from './contract.ts'
import {Sample} from './contract.ts'
import {
	appReadings,
	cpuPercentOf,
	diskReadings,
	machineReadings,
	summary,
	workloadSeries,
	workloadUsage
} from './screen.ts'
import {processKey} from './shared.ts'

import {AppId, InventoryItem, ItemId, Process, UnitId} from '#inventory/contract.ts'
import {processRows} from '#processes/screen.ts'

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
function process(name: string, pid: number, parent: number, memory: number, cpu: Option.Option<number>) {
	return Schema.decodeSync(Process)({
		...Option.match(cpu, {onNone: () => ({}), onSome: value => ({cpu: value})}),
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

function readingsOf(rows: readonly {readonly readings: Option.Option<readonly ReadingOptions[]>}[], index: number) {
	return pipe(
		Array.get(rows, index),
		Option.flatMap(found => found.readings),
		Option.getOrElse(Array.empty<ReadingOptions>)
	)
}

it('keeps live siblings under their own parent without attributing executable history to one instance', () => {
	const rows = processRows(
		{
			...service,
			processes: Option.some([
				process('supervisor', 71_001, 2, 45, Option.some(28)),
				process('worker', 71_002, 71_001, 30, Option.some(12)),
				process('queue', 71_003, 71_001, 20, Option.some(7)),
				process('node', 71_004, 71_002, 12, Option.some(4)),
				process('node', 71_005, 71_003, 15, Option.some(5)),
				process('orphan', 71_006, 99_999, 10, Option.none())
			])
		},
		now,
		Option.some(history([track('node', 100, 95)]))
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
	assert.deepStrictEqual(rows[2]?.readings, Option.none())
	assert.deepStrictEqual(rows[4]?.readings, Option.none())
	assert.lengthOf(readingsOf(rows, 6), 2)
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
	const rows = processRows(service, now, Option.some(history([track('retired', 240, 235, 60), track('older', 3610)])))
	assert.lengthOf(rows, 1)
	const row = pipe(rows, Array.head, Option.getOrThrow)
	assert.deepStrictEqual([row.label, row.depth, row.cpu, row.memory], ['retired', 0, '17%', '7 MiB'])
	assert.match(row.line, /^Last measured at /u)
	assert.deepStrictEqual(
		pipe(
			row.readings,
			Option.getOrElse(Array.empty<ReadingOptions>),
			Array.map(reading => DateTime.toEpochMillis(reading.time) - DateTime.toEpochMillis(reading.from))
		),
		[5000, 5000, 5000]
	)
	assert.isEmpty(processRows(service, now, Option.none()))
})

it('keeps the all-instance history separate when only one worker is still live', () => {
	const old = track('worker', 60)
	const rows = processRows(
		{...service, processes: Option.some([process('worker', 71_001, 2, 45, Option.some(10))])},
		now,
		Option.some(history([{...old, samples: Array.map(old.samples, point => ({...point, cpu: Option.some(45)}))}]))
	)
	assert.lengthOf(rows, 2)
	assert.strictEqual(rows[0]?.cpu, '10%')
	assert.deepStrictEqual(rows[0]?.readings, Option.none())
	assert.strictEqual(rows[1]?.label, 'worker')
	assert.strictEqual(rows[1]?.line, 'All instances over time')
	assert.deepStrictEqual(
		Array.map(readingsOf(rows, 1), reading => reading.value),
		[Option.some(45)]
	)
})

const large = AppId.make('large')
const small = AppId.make('small')
const minor = AppId.make('minor')
const second = Duration.seconds(1)

function app(id: AppId, memory: number, cpu: number) {
	return {cpu: Option.some(cpu), cpuCoverage: Option.some(second), id, memory} satisfies AppSample
}

function sample(at: number, apps: readonly AppSample[], change: Partial<Sample> = {}) {
	return Sample.make({
		apps: Option.some(apps),
		appsCoverage: second,
		cpu: Option.some(40),
		cpuCoverage: second,
		memoryCoverage: second,
		memoryTotal: 1000,
		memoryUsed: 500,
		since: DateTime.makeUnsafe(at),
		step: second,
		storageCoverage: second,
		storageUsed: Option.some(150),
		time: DateTime.makeUnsafe(at),
		...change
	})
}

function machineHistory(samples: readonly Sample[]) {
	return Option.some({
		disks: [],
		error: Option.none(),
		latestCpu: Option.none(),
		load: [],
		samples,
		stale: false,
		time: DateTime.makeUnsafe(10_000)
	} satisfies MachineHistory)
}

it('keeps hours without readings blank even inside a single sparse rollup', () => {
	const batch = Duration.hours(6)
	const sparse = Duration.seconds(2)
	const end = Duration.toMillis(Duration.hours(5)) + 1000
	const owner = AppId.make('service:user:proof.service')
	const item = {...service, scope: Option.some('user' as const)}
	const snapshot = machineHistory([
		sample(1000, [app(owner, 180, 15)], {step: batch}),
		sample(end, [{...app(owner, 180, 15), cpuCoverage: Option.some(sparse)}], {
			appsCoverage: sparse,
			cpu: Option.some(80),
			cpuCoverage: sparse,
			memoryCoverage: sparse,
			since: DateTime.makeUnsafe(2000),
			step: batch,
			storageCoverage: sparse
		})
	])
	const spans = [0, end - 2000]
	assert.deepStrictEqual(
		Array.map(machineReadings(snapshot), reading => DateTime.toEpochMillis(reading.from)),
		spans
	)
	assert.deepStrictEqual(
		Array.map(appReadings(item, snapshot), reading => DateTime.toEpochMillis(reading.from)),
		spans
	)
	assert.deepStrictEqual(
		Array.map(diskReadings(600, snapshot), reading => DateTime.toEpochMillis(reading.from)),
		spans
	)
	const usage = workloadUsage(snapshot)
	assert.isTrue(Option.isSome(usage))
	assert.deepStrictEqual(
		Array.map(workloadSeries(Option.getOrThrow(usage), 'cpu', Option.none()).bins, bin => bin.from),
		spans
	)
	assert.deepStrictEqual(
		Array.map(workloadSeries(Option.getOrThrow(usage), 'memory', Option.none()).bins, bin => bin.from),
		spans
	)
})

it('keeps a fully measured rollup spanning two adjacent storage buckets', () => {
	const step = Duration.hours(6)
	const coverage = Duration.hours(12)
	assert.deepStrictEqual(
		Array.map(
			machineReadings(
				machineHistory([
					sample(Duration.toMillis(coverage), [], {cpuCoverage: coverage, since: DateTime.makeUnsafe(1000), step})
				])
			),
			reading => DateTime.toEpochMillis(reading.from)
		),
		[0]
	)
})

it('keeps large workloads named, combines small ones and measures the remainder against the whole machine', () => {
	const usage = workloadUsage(
		machineHistory([sample(1000, [app(large, 180, 15), app(small, 30, 2), app(minor, 20, 1)])])
	)
	assert.isTrue(Option.isSome(usage))
	const cpu = workloadSeries(Option.getOrThrow(usage), 'cpu', Option.none())
	assert.deepStrictEqual(cpu.bands, [large, 'other', 'system'])
	assert.deepStrictEqual(cpu.bins, [{at: 1000, from: 0, values: [15, 3, 22]}])
	assert.deepStrictEqual(workloadSeries(Option.getOrThrow(usage), 'memory', Option.none()).bins[0]?.values, [18, 5, 27])

	const focused = workloadSeries(Option.getOrThrow(usage), 'cpu', Option.some(small))
	assert.deepStrictEqual(focused.bands, [large, small, 'other', 'system'])
	assert.deepStrictEqual(focused.bins[0]?.values, [15, 2, 1, 22])
})

it('plots partial readings over the span they share, leaving unknown apps and incompatible totals blank', () => {
	const usage = workloadUsage(
		machineHistory([
			sample(1000, [app(large, 180, 15)]),
			sample(2000, [], {apps: Option.none(), appsCoverage: Duration.zero}),
			sample(3000, [{...app(large, 180, 15), cpuCoverage: Option.some(Duration.millis(500))}]),
			sample(4000, [], {cpuCoverage: Duration.millis(500)}),
			sample(5000, [], {appsCoverage: Duration.millis(500)}),
			sample(6000, [app(large, 180, 41)]),
			sample(9000, [])
		])
	)
	assert.isTrue(Option.isSome(usage))
	assert.deepStrictEqual(workloadSeries(Option.getOrThrow(usage), 'cpu', Option.none()).bins, [
		{at: 1000, from: 0, values: [15, 25]},
		{at: 3000, from: 2000, values: [15, 25]},
		{at: 4000, from: 3000, values: [0, 40]},
		{at: 5000, from: 4000, values: [0, 40]},
		{at: 9000, from: 8000, values: [0, 40]}
	])
	assert.deepStrictEqual(
		Array.map(workloadSeries(Option.getOrThrow(usage), 'memory', Option.none()).bins, bin => bin.at),
		[1000, 3000, 4000, 5000, 6000, 9000]
	)
})

it('uses sampled disk bytes over current capacity, preserving unknown and measured zero', () => {
	const readings = machineHistory([
		sample(1000, []),
		sample(2000, [], {storageCoverage: Duration.zero, storageUsed: Option.none()}),
		sample(7000, [], {storageUsed: Option.some(0)})
	])
	assert.deepStrictEqual(diskReadings(0, readings), [])
	assert.deepStrictEqual(
		Array.map(diskReadings(600, readings), reading => reading.value),
		[Option.some(25), Option.none(), Option.some(0)]
	)
	assert.deepStrictEqual(diskReadings(600, readings)[2]?.from, DateTime.makeUnsafe(6000))
})
