import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Number, Option, Predicate, Struct, pipe} from 'effect'

import {ownerOf} from './cgroups.ts'
import {AppSample, CgroupPath, Counters, Disk, Point, Sample} from './contract.ts'
import {expired, rollup, slotsOf, withHeld} from './history.ts'
import {appShares, cgroupUsage, counters, linuxDisks, sample} from './sampling.ts'

import {AppId} from '#inventory/contract.ts'

const POINT = {
	apps: Option.none(),
	cpu: Option.none<number>(),
	measured: Duration.seconds(1),
	memoryTotal: 1024,
	memoryUsed: 768,
	storageUsed: Option.some(750),
	time: DateTime.makeUnsafe(0)
}
const APP = AppId.make('service:user:app.service')

function history(samples: readonly Sample[], range: Duration.Duration, now: DateTime.Utc) {
	return Array.getSomes(slotsOf(samples, range, now))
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
		const read = {apps: Option.none(), disks: [], previous: Option.some(previous)}
		assert.deepStrictEqual(
			(yield* sample(current, 'MemTotal: 1024 kB\nMemAvailable: 256 kB', read)).cpu,
			Option.some(50)
		)
		assert.deepStrictEqual(
			(yield* sample(
				Counters.make(Struct.assign(current, {uptime: Duration.seconds(1)})),
				'MemTotal: 1024 kB\nMemAvailable: 256 kB',
				read
			)).cpu,
			Option.none()
		)
		assert.deepStrictEqual(
			(yield* sample(
				Counters.make(Struct.assign(current, {time: DateTime.makeUnsafe(150_001)})),
				'MemTotal: 1024 kB\nMemAvailable: 256 kB',
				read
			)).cpu,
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

it('weights an existing rollup by the time it measured and counts missing apps as zero', () => {
	const stored = [
		Sample.make({
			...POINT,
			apps: Option.some([AppSample.make({cpu: Option.some(80), id: APP, memory: 1000})]),
			cpu: Option.some(50),
			measured: Duration.seconds(9),
			since: DateTime.makeUnsafe(10_000),
			step: Duration.seconds(10),
			time: DateTime.makeUnsafe(18_000)
		})
	]
	const rolled = rollup(
		Point.make({...POINT, apps: Option.some([]), cpu: Option.some(10), time: DateTime.makeUnsafe(19_000)}),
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

it('names the app a cgroup is, an agents’ slice as the service beside it, and walks into the rest', () => {
	const user = '/user.slice/user-1000.slice/user@1000.service'
	assert.deepStrictEqual(
		Array.map(
			[
				`${user}/app.slice/app-t3code.slice`,
				`${user}/app.slice/app-template.slice`,
				`${user}/app.slice/app-template.slice/template@1.service`,
				'/system.slice/scope.service',
				'/system.slice/docker-abcdef123456789.scope',
				user
			],
			path => Option.getOrUndefined(ownerOf(path, ['app-t3code.slice', 't3code.service']))
		),
		[
			'service:user:t3code.service',
			undefined,
			'service:user:template@1.service',
			'service:system:scope.service',
			'container:abcdef123456',
			undefined
		]
	)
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

it('averages an app’s CPU over the readings it has, not the time between them', () => {
	const rolled = Array.reduce(
		[
			{cpu: 10, second: 0},
			{cpu: 20, second: 5},
			{cpu: 90, second: 6}
		],
		Array.empty<Sample>(),
		(stored, reading) =>
			rollup(
				Point.make({
					...POINT,
					apps: Option.some([AppSample.make({cpu: Option.some(reading.cpu), id: APP, memory: 100})]),
					time: DateTime.makeUnsafe(reading.second * 1000)
				}),
				stored
			)
	)
	assert.deepStrictEqual(
		pipe(Array.head(rolled), Option.flatMap(Struct.get('apps')), Option.map(Array.map(Struct.get('cpu')))),
		Option.some([Option.some(40)])
	)
})

it.effect(
	'reads every disk of df and refuses a row without its numbers',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(yield* linuxDisks('Used Avail\n     1024 1024\n      512  3584\n'), [
			Disk.make({total: 2048, used: 1024}),
			Disk.make({total: 4096, used: 512})
		])
		const error = yield* Effect.flip(linuxDisks('Used Avail\n-\n'))
		assert.strictEqual(error._tag, 'DeployError')
	})
)

it.effect(
	'fails a sample without readable memory as a typed error',
	Effect.fnUntraced(function* () {
		const current = yield* counters('cpu 100 0 100 600 0 0 0 0', '100 0', DateTime.makeUnsafe(0))
		const error = yield* Effect.flip(
			sample(current, 'MemTotal: 1024 kB', {apps: Option.none(), disks: [], previous: Option.none()})
		)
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

it('takes a point still held over the one stored for its bucket, and those no save has stored', () => {
	const [first, second, other] = Array.map(
		[
			{minutes: 1, since: 0},
			{minutes: 1, since: 60_000},
			{minutes: 15, since: 0}
		],
		row => Sample.make({...POINT, since: DateTime.makeUnsafe(row.since), step: Duration.minutes(row.minutes)})
	)
	if (Predicate.isUndefined(first) || Predicate.isUndefined(second) || Predicate.isUndefined(other)) {
		return assert.fail('Expected three points')
	}
	const newer = Sample.make(Struct.assign(first, {cpu: Option.some(70)}))
	assert.deepStrictEqual(withHeld([first], [second, newer, other], Duration.minutes(1)), [newer, second])
})

it('includes the rolling left edge and leaves out what a clock set back has yet to reach', () => {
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
	const before = slotsOf([edge, future], range, DateTime.makeUnsafe(3_639_000))
	assert.strictEqual(before.length, 60)
	assert.deepStrictEqual(before[0], Option.some(edge))
	assert.deepStrictEqual(Array.getSomes(before), [edge])
	const after = slotsOf([edge, future], range, DateTime.makeUnsafe(3_640_000))
	assert.deepStrictEqual(after[59], Option.some(future))
	assert.deepStrictEqual(Array.getSomes(after), [future])
})
