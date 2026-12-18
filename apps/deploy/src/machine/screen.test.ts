import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'

import {
	dayReadout,
	historyNotice,
	boardOf,
	cpuAt as cpuReading,
	linePoints,
	memoryAt,
	slotSpan,
	usedLabel
} from './screen.ts'

import {usageReading} from '#home/screen.ts'
import {AppId} from '#inventory/contract.ts'
import {AppSample, AppStorage, Disk, MachineHistory, Sample} from '#metrics/contract.ts'

const GB = 1e9
const now = DateTime.makeUnsafe(86_400_000)
const second = Duration.seconds(1)
const build = AppId.make('service:user:build.service')
const web = AppId.make('service:user:web.service')

function app(id: AppId, cpu: number, memory: number) {
	return AppSample.make({cpu: Option.some(cpu), cpuCoverage: Option.some(second), id, memory: memory * GB})
}

// The sample that closes the slot `ago` slots before the newest; a slot of the hour lasts a minute.
function sample(ago: number, cpu: number, apps: readonly AppSample[]) {
	const time = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - ago * 60_000)
	return Sample.make({
		appStorage: Option.none(),
		apps: Option.some(apps),
		appsCoverage: second,
		cpu: Option.some(cpu),
		cpuCoverage: second,
		memoryCoverage: second,
		memoryTotal: 64 * GB,
		memoryUsed: 16 * GB,
		since: time,
		step: second,
		storageCoverage: second,
		storageUsed: Option.some(100 * GB),
		time
	})
}

const history = MachineHistory.make({
	disks: [Disk.make({mount: '/', total: 400 * GB, used: 100 * GB})],
	error: Option.none(),
	latestCpu: Option.none(),
	load: [],
	samples: [
		sample(30, 20, [app(build, 6, 0.2), app(web, 2, 2)]),
		sample(10, 80, [app(build, 70, 0.3), app(web, 3, 2.5)]),
		sample(0, 10, [app(build, 3, 0.2), app(web, 2, 2)])
	],
	stale: false,
	time: now
})
const board = boardOf(history, 'hour')

function cpuAt(index: number) {
	return Option.flatMap(board.moments[index] ?? Option.none(), Struct.get('cpu'))
}

it('puts each sample in the slot its time lies in, the newest last, and leaves unread slots empty', () => {
	assert.strictEqual(board.moments.length, 60)
	assert.deepStrictEqual(cpuAt(59), Option.some(10))
	assert.deepStrictEqual(cpuAt(49), Option.some(80))
	assert.deepStrictEqual(cpuAt(29), Option.some(20))
	assert.deepStrictEqual(board.moments[0], Option.none())
	assert.deepStrictEqual(board.moments[54], Option.none())
})

it('spreads ten days over the same sixty slots, four hours each', () => {
	const days = boardOf(Struct.assign(history, {samples: [sample(7200, 40, [])]}), 'days')
	assert.strictEqual(days.slot, 4 * 3_600_000)
	assert.deepStrictEqual(Option.flatMap(days.moments[29] ?? Option.none(), Struct.get('cpu')), Option.some(40))
})

it('draws CPU and memory against the full machine capacity', () => {
	const busiest = Array.filter(linePoints(board, 'ink', Option.none(), cpuReading, 100), bar => bar.x === 49)
	assert.strictEqual(Number.sumAll(Array.map(busiest, Struct.get('y'))), 0.8)
	const memory = linePoints(board, 'ink', Option.some(web), memoryAt, 64 * GB)
	assert.deepStrictEqual(
		Array.map(memory, bar => [bar.x, bar.y]),
		[
			[29, 2 / 64],
			[49, 2.5 / 64],
			[59, 2 / 64]
		]
	)
})

it('words used bytes as the board shows them', () => {
	assert.strictEqual(usedLabel(16 * GB, 64 * GB), '16.0 / 64.0\u00a0GB')
	assert.strictEqual(usedLabel(450e6, 0), '450\u00a0MB')
})

it('judges a live history by its sampling time even as it awaits the next sample', () => {
	const stream = AsyncResult.success(history, {waiting: true})
	assert.deepStrictEqual(historyNotice(stream, now), Option.none())
	assert.isTrue(Option.isSome(historyNotice(stream, DateTime.add(now, {seconds: 91}))))
})

it('keeps a measured zero in the service line and leaves unread slots out', () => {
	const idle = Struct.assign(history, {samples: [sample(0, 0, [app(web, 0, 0)])]})
	const points = linePoints(boardOf(idle, 'hour'), 'ink', Option.some(web), cpuReading, 100)
	assert.deepStrictEqual(points, [{color: 'ink', x: 59, y: 0}])
})

it('spans each slot over exactly the readings the board files in it', () => {
	// The samples 30, 10 and 0 minutes before the newest fill slots 29, 49 and 59.
	Array.forEach([30, 10, 0], ago => {
		const index = 59 - ago
		const time = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - ago * 60_000)
		const span = slotSpan(board, index)
		assert.isTrue(Option.isSome(board.moments[index] ?? Option.none()))
		assert.isTrue(DateTime.isGreaterThan(time, span.start) && DateTime.isLessThanOrEqualTo(time, span.end))
	})
	const last = slotSpan(board, Number.decrement(board.moments.length))
	assert.strictEqual(Duration.toMillis(DateTime.distance(last.start, last.end)), 60_000)
	assert.isTrue(DateTime.isLessThanOrEqualTo(now, last.end))
})

it('distinguishes adjacent four-hour intervals and clips the outer edges to the displayed ten days', () => {
	const time = DateTime.makeUnsafe('2026-12-16T13:04:00Z')
	const days = boardOf(Struct.assign(history, {time}), 'days')
	assert.strictEqual(
		DateTime.toEpochMillis(slotSpan(days, 0).start),
		DateTime.toEpochMillis(DateTime.subtract(time, {days: 10}))
	)
	assert.notStrictEqual(dayReadout(days, 29), dayReadout(days, 30))
	assert.isTrue(String.endsWith(dayReadout(days, 59), inZone(time, 'minute')))
})

it('ranks an app by its newest reading of the metric chosen, its disk from the newest storage read', () => {
	const stored = Struct.assign(history, {
		samples: [
			Struct.assign(sample(10, 80, [app(build, 70, 0.3)]), {
				appStorage: Option.some([AppStorage.make({id: build, used: 40 * GB})])
			}),
			sample(0, 10, [app(build, 3, 0.2)])
		]
	})
	const machine = {diskTotal: 400 * GB, memoryTotal: 64 * GB}
	const read = boardOf(stored, 'hour')
	assert.deepStrictEqual(
		Array.map(['cpu', 'memory', 'storage'] as const, metric =>
			Option.map(usageReading(read, build, metric, machine), found => [found.value, found.share])
		),
		[Option.some([3, 0.03]), Option.some([0.2 * GB, 0.2 / 64]), Option.some([40 * GB, 0.1])]
	)
	assert.deepStrictEqual(usageReading(read, web, 'storage', machine), Option.none())
})
