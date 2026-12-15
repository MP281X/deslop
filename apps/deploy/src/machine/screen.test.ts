import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {historyNotice, boardOf, cpuAt as cpuReading, indexOf, linePoints, memoryAt, usedLabel} from './screen.ts'

import {AppId} from '#inventory/contract.ts'
import {AppSample, Disk, MachineHistory, Sample} from '#metrics/contract.ts'

const GB = 1e9
const now = DateTime.makeUnsafe(86_400_000)
const second = Duration.seconds(1)
const build = AppId.make('service:user:build.service')
const web = AppId.make('service:user:web.service')

function app(id: AppId, cpu: number, memory: number) {
	return AppSample.make({cpu: Option.some(cpu), cpuCoverage: Option.some(second), id, memory: memory * GB})
}

// The sample that closes the slot `ago` slots before the newest; a slot of a day lasts 24 minutes.
function sample(ago: number, cpu: number, apps: readonly AppSample[]) {
	const time = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - ago * 1_440_000)
	return Sample.make({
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
const board = boardOf(history, '24h')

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

it('keeps a chosen moment by its calendar slot, which leaves the window when it ages out', () => {
	assert.deepStrictEqual(indexOf(board, board.first + 12), Option.some(12))
	assert.deepStrictEqual(indexOf(board, Number.decrement(board.first)), Option.none())
	assert.deepStrictEqual(indexOf(board, Number.increment(board.first + 59)), Option.none())
})

it('draws the machine’s CPU on a scale of the whole machine, and a service’s memory under its own peak', () => {
	const busiest = Array.filter(linePoints(board, 'blue', Option.none(), cpuReading), bar => bar.x === 49)
	assert.strictEqual(Number.sumAll(Array.map(busiest, Struct.get('y'))), 0.8)
	const memory = linePoints(board, 'blue', Option.some(web), memoryAt)
	assert.deepStrictEqual(
		Array.map(memory, bar => [bar.x, bar.value, bar.y]),
		[
			[29, 2 * GB, (2 * GB) / (2.5 * GB * 1.06)],
			[49, 2.5 * GB, (2.5 * GB) / (2.5 * GB * 1.06)],
			[59, 2 * GB, (2 * GB) / (2.5 * GB * 1.06)]
		]
	)
})

it('words used bytes as the board shows them', () => {
	assert.strictEqual(usedLabel(16 * GB, 64 * GB), '16.0 / 64.0 GB')
	assert.strictEqual(usedLabel(450e6, 0), '450 MB')
})

it('judges a live history by its sampling time even as it awaits the next sample', () => {
	const stream = AsyncResult.success(history, {waiting: true})
	assert.deepStrictEqual(historyNotice(stream, now), Option.none())
	assert.isTrue(Option.isSome(historyNotice(stream, DateTime.add(now, {seconds: 91}))))
})

it('keeps a measured zero in the service line and leaves unread slots out', () => {
	const idle = Struct.assign(history, {samples: [sample(0, 0, [app(web, 0, 0)])]})
	const points = linePoints(boardOf(idle, '24h'), 'blue', Option.some(web), cpuReading)
	assert.deepStrictEqual(points, [{color: 'blue', value: 0, x: 59, y: 0}])
})
