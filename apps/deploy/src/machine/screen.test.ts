import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {historyNotice, boardOf, cpuAt as cpuReading, fixedLinePoints, memoryAt} from './screen.ts'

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
const board = boardOf(history, '1h')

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

it('judges a live history by its sampling time even as it awaits the next sample', () => {
	const stream = AsyncResult.success(history, {waiting: true})
	assert.deepStrictEqual(historyNotice(stream, now), Option.none())
	assert.isTrue(Option.isSome(historyNotice(stream, DateTime.add(now, {seconds: 91}))))
})

it('keeps a measured zero as a reading, against the full capacity it is given', () => {
	const points = Array.map(
		boardOf(Struct.assign(history, {samples: [sample(0, 0, [app(web, 0, 0)])]}), '1h').moments,
		moment => cpuReading(moment, Option.some(web))
	)
	assert.deepStrictEqual(fixedLinePoints(points, 100), [{x: 59, y: 0}])
	const memory = Array.map(board.moments, moment => memoryAt(moment, Option.some(web)))
	assert.deepStrictEqual(
		Array.map(fixedLinePoints(memory, 64 * GB), point => [point.x, point.y]),
		[
			[29, 2 / 64],
			[49, 2.5 / 64],
			[59, 2 / 64]
		]
	)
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
	const read = boardOf(stored, '1h')
	assert.deepStrictEqual(
		Array.map(['cpu', 'memory', 'storage'] as const, metric =>
			Option.map(usageReading(read, build, metric, machine), found => [found.value, found.share])
		),
		[Option.some([3, 0.03]), Option.some([0.2 * GB, 0.2 / 64]), Option.some([40 * GB, 0.1])]
	)
	assert.deepStrictEqual(usageReading(read, web, 'storage', machine), Option.none())
})
