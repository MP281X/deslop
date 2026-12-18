import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, HashMap, Number, Option, Struct, pipe} from 'effect'

import {AppMeasurement, AppSample, AppStorage, CgroupPath, Counters, Disk, Point, Sample} from './contract.ts'
import {alignedSamples, EMPTY_HISTORY, expired, historySamples, rollup, updateHistory} from './history.ts'
import {appCgroup, appShares, cgroupUsage, counters, linuxDisks, sample} from './sampling.ts'

import {AppId} from '#inventory/contract.ts'

const POINT = {
	appStorage: Option.none(),
	apps: Option.none(),
	appsCoverage: Duration.zero,
	cpu: Option.none<number>(),
	cpuCoverage: Duration.zero,
	memoryCoverage: Duration.seconds(1),
	memoryTotal: 1024,
	memoryUsed: 768,
	storageCoverage: Duration.seconds(1),
	storageUsed: Option.some(750),
	time: DateTime.makeUnsafe(0)
}
const APP = AppId.make('service:user:app.service')

function history(samples: readonly Sample[], range: Duration.Duration, now: DateTime.Utc) {
	return historySamples(updateHistory(EMPTY_HISTORY, samples, range, now).slots)
}

it.effect(
	'measures CPU deltas and leaves resets and gaps unmeasured',
	Effect.fnUntraced(function* () {
		const previous = yield* counters('cpu 100 0 100 600 0 0 0 0', '100 0', DateTime.makeUnsafe(30_000))
		const current = Counters.make({
			cpuIdle: Duration.millis(7000),
			cpuTotal: Duration.millis(10_000),
			time: DateTime.makeUnsafe(60_000),
			uptime: Duration.seconds(130)
		})
		assert.deepStrictEqual(
			(yield* sample(current, 'MemTotal: 1024 kB\nMemAvailable: 256 kB', [], Option.some(previous), Option.none()))
				.point.cpu,
			Option.some(50)
		)
		assert.deepStrictEqual(
			(yield* sample(
				Counters.make(Struct.assign(current, {uptime: Duration.seconds(1)})),
				'MemTotal: 1024 kB\nMemAvailable: 256 kB',
				[],
				Option.some(previous),
				Option.none()
			)).point.cpu,
			Option.none()
		)
		assert.deepStrictEqual(
			(yield* sample(
				Counters.make(Struct.assign(current, {time: DateTime.makeUnsafe(150_001)})),
				'MemTotal: 1024 kB\nMemAvailable: 256 kB',
				[],
				Option.some(previous),
				Option.none()
			)).point.cpu,
			Option.none()
		)
	})
)

it('reads each range from plain samples and keeps missing readings unmeasured', () => {
	const points = [
		Sample.make({
			...POINT,
			since: DateTime.makeUnsafe(1000),
			step: Duration.minutes(1),
			time: DateTime.makeUnsafe(1000)
		}),
		Sample.make({
			...POINT,
			cpu: Option.some(20),
			cpuCoverage: Duration.seconds(1),
			since: DateTime.makeUnsafe(61_000),
			step: Duration.minutes(1),
			time: DateTime.makeUnsafe(61_000)
		})
	]
	assert.deepStrictEqual(
		Array.map(history(points, Duration.minutes(60), DateTime.makeUnsafe(61_000)), Struct.get('cpu')),
		[Option.none(), Option.some(20)]
	)
	assert.isEmpty(history(points, Duration.minutes(1), DateTime.makeUnsafe(180_000)))
})

it('weights an existing rollup by its coverage and counts missing apps as zero', () => {
	const stored = [
		Sample.make({
			...POINT,
			apps: Option.some([
				AppSample.make({cpu: Option.some(80), cpuCoverage: Option.some(Duration.seconds(9)), id: APP, memory: 1000})
			]),
			appsCoverage: Duration.seconds(9),
			cpu: Option.some(50),
			cpuCoverage: Duration.seconds(9),
			memoryCoverage: Duration.seconds(9),
			since: DateTime.makeUnsafe(10_000),
			step: Duration.seconds(10),
			time: DateTime.makeUnsafe(18_000)
		})
	]
	const rolled = rollup(
		Point.make({
			...POINT,
			apps: Option.some([]),
			appsCoverage: Duration.seconds(1),
			cpu: Option.some(10),
			cpuCoverage: Duration.seconds(1),
			time: DateTime.makeUnsafe(19_000)
		}),
		stored
	)
	assert.deepStrictEqual(
		Array.map(rolled, point => Duration.toMillis(point.step)),
		[10_000, 60_000, 900_000, 3_600_000, 21_600_000]
	)
	const merged = Option.getOrThrow(Array.findFirst(rolled, point => Duration.equals(point.step, Duration.seconds(10))))
	assert.deepStrictEqual(
		[merged.cpu, Option.map(merged.apps, apps => Array.map(apps, app => [app.cpu, app.memory]))],
		[Option.some(46), Option.some([[Option.some(72), 900]])]
	)
})

it('weights an already averaged sample by the time it measured, not the time it spans', () => {
	assert.deepStrictEqual(
		history(
			[
				Sample.make({
					...POINT,
					cpu: Option.some(0),
					cpuCoverage: Duration.seconds(5),
					since: DateTime.makeUnsafe(1000),
					step: Duration.minutes(1),
					time: DateTime.makeUnsafe(10_000)
				}),
				Sample.make({
					...POINT,
					cpu: Option.some(100),
					cpuCoverage: Duration.seconds(5),
					since: DateTime.makeUnsafe(11_000),
					step: Duration.minutes(1),
					time: DateTime.makeUnsafe(20_000)
				})
			],
			Duration.minutes(60),
			DateTime.makeUnsafe(20_000)
		)[0]?.cpu,
		Option.some(50)
	)
})

it('reads service cgroups while leaving nested app slices to their owning group', () => {
	assert.isTrue(
		appCgroup('/user.slice/user-1000.slice/user@1000.service/app.slice/app-t3code.slice', [
			'app-t3code.slice',
			't3code.service'
		])
	)
	assert.isFalse(
		appCgroup('/user.slice/user-1000.slice/user@1000.service/app.slice/app-t3code.slice/app-t3code-agents.slice', [
			'app-t3code-agents.slice'
		])
	)
	assert.isTrue(appCgroup('/system.slice/docker-abcdef123456789.scope', []))
})

it('excludes reclaimable cache from reported cgroup memory', () => {
	assert.deepStrictEqual(
		cgroupUsage(
			'usage_usec 5000000\n',
			'anon 3000000\nfile 9000000\nkernel 2000000\nshmem 1000000\nslab_reclaimable 1500000\n'
		),
		Option.some({memory: 4_500_000, usage: Duration.millis(5000)})
	)
})

it('combines CPU deltas of an app across its service and child slice', () => {
	const service = CgroupPath.make('/app.slice/a.service')
	const slice = CgroupPath.make('/app.slice/app-a.slice')
	const previous = {
		cgroups: {
			[service]: {id: APP, memory: 1_048_576, usage: Duration.millis(1000)},
			[slice]: {id: APP, memory: 1_048_576, usage: Duration.millis(500)}
		},
		time: DateTime.makeUnsafe(0),
		total: Duration.millis(10_000)
	}
	const current = {
		cgroups: {
			[service]: {id: APP, memory: 2_097_152, usage: Duration.millis(2000)},
			[slice]: {id: APP, memory: 1_048_576, usage: Duration.millis(1500)}
		},
		time: DateTime.makeUnsafe(1000),
		total: Duration.millis(18_000)
	}
	assert.deepStrictEqual(
		Array.map(appShares(current, Option.some(previous)), app => [app.cpu, app.memory]),
		[[Option.some(25), 3_145_728]]
	)
	assert.deepStrictEqual(
		appShares({...current, time: DateTime.makeUnsafe(100_000)}, Option.some(previous))[0]?.cpu,
		Option.none()
	)
})

it('averages apps over the seconds that measured them, an empty measurement counting as nothing used', () => {
	const rolled = Array.reduce(Array.range(0, 4), Array.empty<Sample>(), (stored, second) =>
		rollup(
			Point.make({
				...POINT,
				apps: Option.some(second === 0 ? [AppMeasurement.make({cpu: Option.none(), id: APP, memory: 100})] : []),
				appsCoverage: Duration.seconds(1),
				time: DateTime.makeUnsafe(second * 1000)
			}),
			stored
		)
	)
	assert.deepStrictEqual(
		pipe(Array.head(rolled), Option.flatMap(Struct.get('apps')), Option.map(Array.map(app => app.memory))),
		Option.some([20])
	)
})

function rollApp(readings: readonly {cpu: Option.Option<number>; second: number}[]) {
	return Array.reduce(readings, Array.empty<Sample>(), (stored, reading) =>
		rollup(
			Point.make({
				...POINT,
				apps: Option.some([AppMeasurement.make({cpu: reading.cpu, id: APP, memory: 100})]),
				appsCoverage: Duration.seconds(1),
				time: DateTime.makeUnsafe(reading.second * 1000)
			}),
			stored
		)
	)
}

function appCpu(rolled: readonly Sample[]) {
	return pipe(
		Array.head(rolled),
		Option.flatMap(Struct.get('apps')),
		Option.flatMap(Array.head),
		Option.flatMap(Struct.get('cpu'))
	)
}

it('averages an app’s CPU over the time it was read, however long it was running', () => {
	// An app's first second has no CPU to difference: the next two average 80 and 20, not 60.
	assert.deepStrictEqual(
		appCpu(
			rollApp([
				{cpu: Option.none(), second: 0},
				{cpu: Option.some(80), second: 1},
				{cpu: Option.some(20), second: 2}
			])
		),
		Option.some(50)
	)
	// Seconds between the readings went unread: each reading still weighs one second.
	assert.deepStrictEqual(
		appCpu(
			rollApp([
				{cpu: Option.some(10), second: 0},
				{cpu: Option.some(20), second: 5},
				{cpu: Option.some(90), second: 6}
			])
		),
		Option.some(40)
	)
})

it.effect(
	'reads a mount point with spaces from df and refuses a row without its numbers',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(yield* linuxDisks('Mounted on 1B-blocks Used\n/ 2048 1024\n/mnt/Team Café  4096 512\n'), [
			Disk.make({mount: '/', total: 2048, used: 1024}),
			Disk.make({mount: '/mnt/Team Café', total: 4096, used: 512})
		])
		const error = yield* Effect.flip(linuxDisks('Mounted on 1B-blocks Used\n/mnt/broken -\n'))
		assert.strictEqual(error._tag, 'DeployError')
	})
)

it.effect(
	'fails a sample without readable memory as a typed error',
	Effect.fnUntraced(function* () {
		const current = yield* counters('cpu 100 0 100 600 0 0 0 0', '100 0', DateTime.makeUnsafe(0))
		const error = yield* Effect.flip(sample(current, 'MemTotal: 1024 kB', [], Option.none(), Option.none()))
		assert.strictEqual(error._tag, 'SchemaError')
		assert.strictEqual((yield* Effect.flip(counters('cpu 1 2', '100 0', DateTime.makeUnsafe(0))))._tag, 'SchemaError')
	})
)

it('keeps a buffered point while its range still shows it', () => {
	const point = Sample.make({...POINT, since: DateTime.makeUnsafe(0), step: Duration.seconds(10)})
	assert.isFalse(expired(point, DateTime.makeUnsafe(610_000)))
	assert.isTrue(expired(point, DateTime.makeUnsafe(610_001)))
})

it('keeps an hourly point for the ten days that read it after the week has passed', () => {
	const point = Sample.make({...POINT, since: DateTime.makeUnsafe(0), step: Duration.hours(1)})
	const tenDays = Duration.toMillis(Duration.sum(Duration.days(10), Duration.hours(1)))
	assert.isFalse(expired(point, DateTime.makeUnsafe(Duration.toMillis(Duration.days(8)))))
	assert.isFalse(expired(point, DateTime.makeUnsafe(tenDays)))
	assert.isTrue(expired(point, DateTime.makeUnsafe(Number.increment(tenDays))))
})

it('updates the affected slot without moving the others, and includes the rolling left edge', () => {
	const now = DateTime.makeUnsafe(3_639_000)
	const range = Duration.hours(1)
	const edge = Sample.make({
		...POINT,
		since: DateTime.makeUnsafe(0),
		step: Duration.minutes(1),
		time: DateTime.makeUnsafe(40_000)
	})
	const future = Sample.make({
		...POINT,
		since: DateTime.makeUnsafe(3_600_000),
		step: Duration.minutes(1),
		time: DateTime.makeUnsafe(3_640_000)
	})
	const first = updateHistory(EMPTY_HISTORY, [edge, future], range, now)
	assert.strictEqual(HashMap.size(first.slots), 1)
	assert.strictEqual(HashMap.getUnsafe(first.slots, 2), edge)
	const second = updateHistory(first, [], range, DateTime.makeUnsafe(3_639_500))
	assert.strictEqual(HashMap.getUnsafe(second.slots, 2), edge)
	const third = updateHistory(second, [], range, DateTime.makeUnsafe(3_640_000))
	assert.strictEqual(HashMap.size(third.slots), 1)
	assert.strictEqual(HashMap.getUnsafe(third.slots, 61), future)
	const aligned = alignedSamples(third.slots, range, DateTime.makeUnsafe(3_640_000))
	assert.strictEqual(aligned.length, 60)
	assert.deepStrictEqual(Array.getSomes(aligned), [future])
})

it('keeps CPU with unknown coverage as a single point and leaves its aggregate unmeasured', () => {
	const legacy = Sample.make({
		...POINT,
		apps: Option.some([AppSample.make({cpu: Option.some(30), cpuCoverage: Option.none(), id: APP, memory: 100})]),
		appsCoverage: Duration.seconds(1),
		since: DateTime.makeUnsafe(1000),
		step: Duration.seconds(10),
		time: DateTime.makeUnsafe(1000)
	})
	assert.deepStrictEqual(appCpu(history([legacy], Duration.minutes(10), DateTime.makeUnsafe(1000))), Option.some(30))
	const measured = Point.make({
		...POINT,
		apps: Option.some([AppMeasurement.make({cpu: Option.some(40), id: APP, memory: 100})]),
		appsCoverage: Duration.seconds(1),
		time: DateTime.makeUnsafe(2000)
	})
	assert.deepStrictEqual(appCpu(rollup(measured, [legacy])), Option.none())
})

function storagePoint(seconds: number, appStorage: Option.Option<readonly AppStorage[]>) {
	return Point.make({...POINT, appStorage, time: DateTime.makeUnsafe(seconds * 1000)})
}

function minuteStorage(rows: readonly Sample[]) {
	return pipe(
		rows,
		Array.findFirst(row => Duration.equals(row.step, Duration.minutes(1))),
		Option.flatMap(Struct.get('appStorage'))
	)
}

it('keeps the newest disk reading of a bucket, and an older one until a reading follows', () => {
	const first = [AppStorage.make({id: APP, used: 1000})]
	const second = [AppStorage.make({id: APP, used: 3000})]
	const unread = rollup(storagePoint(2, Option.none()), rollup(storagePoint(1, Option.some(first)), []))
	assert.deepStrictEqual(minuteStorage(unread), Option.some(first))
	assert.deepStrictEqual(minuteStorage(rollup(storagePoint(3, Option.some(second)), unread)), Option.some(second))
})
