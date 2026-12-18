import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct, pipe} from 'effect'

import {AppSample, AppStorage, Disk, HistoryRead, Sample} from './contract.ts'
import {MetricSummary, ResourceHistoryInput, focusedResourceHistory} from './mcp.ts'

import {AppId, ItemId, Snapshot, UnitId} from '#inventory/contract.ts'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
const NOW = DateTime.makeUnsafe(1_700_000_000_000)
const STEP = Duration.minutes(1)
const MINUTE = Duration.minutes(1)

const GATEWAY = AppId.make('service:user:deslop-gateway.service')
const SCOPE = AppId.make('service:user:deslop-scope.service')
const T3 = AppId.make('service:user:t3code.service')
const STASH = AppId.make('service:user:deslop-stash.service')

const snapshot = Snapshot.make({
	items: [
		{
			detail: 'Tailnet peer',
			hostname: Option.some('worker.tailnet.ts.net'),
			id: ItemId.make('peer:self'),
			kind: 'peer',
			name: 'worker',
			self: Option.some(true),
			state: 'online',
			url: Option.none()
		},
		{
			active: true,
			detail: 'Gateway',
			id: ItemId.make('user:deslop-gateway.service'),
			kind: 'service',
			name: UnitId.make('deslop-gateway.service'),
			running: true,
			scope: Option.some('user'),
			state: 'running',
			url: Option.none()
		},
		{
			active: true,
			detail: 'Scope',
			id: ItemId.make('user:deslop-scope.service'),
			kind: 'service',
			name: UnitId.make('deslop-scope.service'),
			running: true,
			scope: Option.some('user'),
			state: 'running',
			url: Option.none()
		},
		{
			active: true,
			detail: 'T3 Code',
			id: ItemId.make('user:t3code.service'),
			kind: 'service',
			name: UnitId.make('t3code.service'),
			running: true,
			scope: Option.some('user'),
			state: 'running',
			url: Option.none()
		},
		{
			active: true,
			detail: 'Stash',
			id: ItemId.make('user:deslop-stash.service'),
			kind: 'service',
			name: UnitId.make('deslop-stash.service'),
			running: true,
			scope: Option.some('user'),
			state: 'running',
			url: Option.none()
		}
	],
	sources: [],
	time: NOW
})

function sampleAt(
	minutesAgo: number,
	options: {
		readonly apps: Option.Option<readonly AppSample[]>
		readonly cpu: Option.Option<number>
		readonly memoryUsed: number
		readonly storageUsed: Option.Option<number>
	}
) {
	const time = DateTime.subtract(NOW, {minutes: minutesAgo})
	return Sample.make({
		appStorage: Option.none(),
		apps: options.apps,
		appsCoverage: Option.isSome(options.apps) ? MINUTE : Duration.zero,
		cpu: options.cpu,
		cpuCoverage: Option.isSome(options.cpu) ? MINUTE : Duration.zero,
		memoryCoverage: MINUTE,
		memoryTotal: 16 * GIB,
		memoryUsed: options.memoryUsed,
		since: DateTime.subtractDuration(time, STEP),
		step: STEP,
		storageCoverage: Option.isSome(options.storageUsed) ? MINUTE : Duration.zero,
		storageUsed: options.storageUsed,
		time
	})
}

const earlier = sampleAt(2, {
	apps: Option.some([
		AppSample.make({cpu: Option.some(40), cpuCoverage: Option.some(MINUTE), id: GATEWAY, memory: 200 * MIB}),
		AppSample.make({cpu: Option.some(10), cpuCoverage: Option.some(MINUTE), id: T3, memory: 1200 * MIB}),
		AppSample.make({cpu: Option.some(2), cpuCoverage: Option.some(MINUTE), id: SCOPE, memory: 400 * MIB}),
		AppSample.make({cpu: Option.none(), cpuCoverage: Option.some(Duration.zero), id: STASH, memory: 100 * MIB})
	]),
	cpu: Option.some(60),
	memoryUsed: 4 * GIB,
	storageUsed: Option.some(50 * GIB)
})

// Latest sample has gateway idle (absent) and t3code lower CPU, proving ranking uses window-weighted means instead of instant-only readings.
const latest = sampleAt(0, {
	apps: Option.some([
		AppSample.make({cpu: Option.some(6), cpuCoverage: Option.some(MINUTE), id: T3, memory: 1000 * MIB}),
		AppSample.make({cpu: Option.some(4), cpuCoverage: Option.some(MINUTE), id: SCOPE, memory: 400 * MIB}),
		AppSample.make({cpu: Option.none(), cpuCoverage: Option.some(Duration.zero), id: STASH, memory: 100 * MIB})
	]),
	cpu: Option.some(20),
	memoryUsed: 8 * GIB,
	storageUsed: Option.some(50 * GIB)
})

const slots: readonly Option.Option<Sample>[] = [
	...Array.makeBy(57, () => Option.none<Sample>()),
	Option.some(earlier),
	Option.none(),
	Option.some(latest)
]

const history = HistoryRead.make({
	disks: [Disk.make({mount: '/', total: 100 * GIB, used: 50 * GIB})],
	error: Option.none(),
	latestCpu: Option.some(20),
	load: [1.2, 0.8, 0.5],
	samples: [earlier, latest],
	slots,
	stale: false,
	time: NOW
})

it('aggregates apps across the whole window rather than only the latest sample and respects cpu sort and limit without a synthetic other row', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({limit: 3, minutes: 60, sort: 'cpu'})
	const result = focusedResourceHistory({history, snapshot}, input)

	assert.deepStrictEqual(result.host, Option.some('worker'))
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['gateway', 'T3 Code', 'scope'])
	assert.deepStrictEqual(result.apps[0]?.cpu, Option.some(20))
	assert.deepStrictEqual(result.apps[0]?.cpuMax, Option.some(40))
	assert.strictEqual(result.apps[0]?.mib, 100)
	assert.strictEqual(result.apps[0]?.mibMax, 200)
	assert.deepStrictEqual(result.apps[1]?.cpu, Option.some(8))
	assert.deepStrictEqual(result.apps[1]?.cpuMax, Option.some(10))
	assert.strictEqual(result.apps[1]?.mib, 1100)
	assert.strictEqual(result.apps[1]?.mibMax, 1200)
	assert.deepStrictEqual(result.series, Option.none())
	assert.deepStrictEqual(
		result.cpuPct,
		MetricSummary.make({
			last: Option.some(20),
			max: Option.some(60),
			mean: Option.some(40),
			min: Option.some(20),
			samples: 2
		})
	)
})

it('defaults to 60 minutes, memory sort, limit 10 and series false', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({})
	assert.strictEqual(Duration.toMinutes(input.minutes), 60)
	assert.strictEqual(input.sort, 'memory')
	assert.strictEqual(input.limit, 10)
	assert.isFalse(input.series)

	const result = focusedResourceHistory({history, snapshot}, input)
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['T3 Code', 'scope', 'gateway', 'stash'])
})

it('filters by app substring and adds aligned per-app series only when series=true', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({app: 'GATE', minutes: 60, series: true})
	const result = focusedResourceHistory({history, snapshot}, input)

	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['gateway'])
	const series = Option.getOrThrow(result.series)
	assert.strictEqual(series.cpuPct.length, 60)
	assert.deepStrictEqual(series.cpuPct[57], Option.some(60))
	assert.deepStrictEqual(series.cpuPct[58], Option.none())
	assert.deepStrictEqual(series.cpuPct[59], Option.some(20))

	const appSeries = Option.getOrThrow(series.apps)
	assert.strictEqual(appSeries.length, 1)
	assert.strictEqual(appSeries[0]?.name, 'gateway')
	assert.deepStrictEqual(appSeries[0]?.cpuPct[57], Option.some(40))
	assert.deepStrictEqual(appSeries[0]?.cpuPct[59], Option.none())
	assert.deepStrictEqual(appSeries[0]?.mib[57], Option.some(200))
	assert.deepStrictEqual(appSeries[0]?.mib[59], Option.none())
})

it('keeps unread CPU below zero CPU when sorting by cpu', () => {
	const zeroCpuSample = sampleAt(0, {
		apps: Option.some([
			AppSample.make({cpu: Option.some(0), cpuCoverage: Option.some(MINUTE), id: SCOPE, memory: 50 * MIB}),
			AppSample.make({cpu: Option.none(), cpuCoverage: Option.some(Duration.zero), id: STASH, memory: 500 * MIB})
		]),
		cpu: Option.some(1),
		memoryUsed: 2 * GIB,
		storageUsed: Option.none()
	})
	const read = HistoryRead.make({
		disks: [],
		error: Option.some('Partial sample'),
		latestCpu: Option.some(1),
		load: [],
		samples: [zeroCpuSample],
		slots: [...Array.makeBy(59, () => Option.none<Sample>()), Option.some(zeroCpuSample)],
		stale: true,
		time: NOW
	})
	const result = focusedResourceHistory(
		{history: read, snapshot},
		Schema.decodeSync(ResourceHistoryInput)({minutes: 60, sort: 'cpu'})
	)
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['scope', 'stash'])
	assert.deepStrictEqual(result.error, Option.some('Partial sample'))
	assert.deepStrictEqual(result.stale, Option.some(true))
})

it('weights partial machine slots by measured time and keeps current CPU separate', () => {
	const full = Sample.make(Struct.assign(earlier, {cpu: Option.some(1)}))
	const partial = Sample.make(Struct.assign(latest, {cpu: Option.some(61), cpuCoverage: Duration.seconds(1)}))
	const read = HistoryRead.make(
		Struct.assign(history, {
			latestCpu: Option.some(90),
			samples: [full, partial],
			slots: [Option.some(full), Option.some(partial)]
		})
	)
	const result = focusedResourceHistory({history: read, snapshot}, Schema.decodeSync(ResourceHistoryInput)({}))
	assert.deepEqual(result.cpuPct.mean, Option.some(2))
	assert.deepEqual(Option.flatMap(result.now, Struct.get('cpuPct')), Option.some(90))
})

it('breaks apparent ties on unrounded readings before limiting the result', () => {
	const close = Sample.make(
		Struct.assign(latest, {
			apps: Option.some([
				AppSample.make({cpu: Option.some(1.04), cpuCoverage: Option.some(MINUTE), id: GATEWAY, memory: MIB}),
				AppSample.make({cpu: Option.some(0.96), cpuCoverage: Option.some(MINUTE), id: SCOPE, memory: 500 * MIB})
			])
		})
	)
	const window = HistoryRead.make(Struct.assign(history, {samples: [close], slots: [Option.some(close)]}))
	const input = Schema.decodeSync(ResourceHistoryInput)({limit: 1, minutes: 60, sort: 'cpu'})
	assert.strictEqual(focusedResourceHistory({history: window, snapshot}, input).apps[0]?.name, 'gateway')
})

function diskReading(t3: number) {
	return Option.some([
		AppStorage.make({id: AppId.make('service:user:preview-stash-t3-1.service'), used: 300 * MIB}),
		AppStorage.make({id: SCOPE, used: 4 * GIB}),
		AppStorage.make({id: T3, used: t3})
	])
}

it('ranks by the newest disk reading, including a workload that held no memory, with its disk series', () => {
	const before = Sample.make(Struct.assign(earlier, {appStorage: diskReading(90 * GIB)}))
	const after = Sample.make(Struct.assign(latest, {appStorage: diskReading(100 * GIB)}))
	const read = HistoryRead.make(
		Struct.assign(history, {samples: [before, after], slots: [Option.some(before), Option.some(after)]})
	)
	const ranked = focusedResourceHistory(
		{history: read, snapshot},
		Schema.decodeSync(ResourceHistoryInput)({limit: 4, sort: 'disk'})
	)
	assert.deepStrictEqual(Array.map(ranked.apps, Struct.get('name')), [
		'T3 Code',
		'scope',
		'preview-stash-t3-1',
		// Without a disk reading, memory breaks the tie.
		'gateway'
	])
	assert.deepStrictEqual(Array.map(ranked.apps, Struct.get('diskMib')), [
		Option.some(102_400),
		Option.some(4096),
		Option.some(300),
		Option.none()
	])
	assert.strictEqual(ranked.apps[2]?.mib, 0)

	const series = pipe(
		focusedResourceHistory(
			{history: read, snapshot},
			Schema.decodeSync(ResourceHistoryInput)({app: 't3code', series: true})
		).series,
		Option.flatMap(Struct.get('apps')),
		Option.getOrThrow
	)
	assert.deepStrictEqual(series[0]?.diskMib, [Option.some(92_160), Option.some(102_400)])
})
