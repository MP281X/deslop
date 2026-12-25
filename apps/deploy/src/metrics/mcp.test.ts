import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct} from 'effect'

import {AppSample, MetricSummary, Sample} from './contract.ts'
import {ResourceHistoryInput, focusedResourceHistory} from './mcp.ts'

import {AppId, InventoryItem, ItemId} from '#inventory/contract.ts'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
const NOW = DateTime.makeUnsafe(1_700_000_000_000)
const STEP = Duration.minutes(1)
const MINUTE = Duration.minutes(1)

const GATEWAY = AppId.make('service:user:deslop-gateway.service')
const SCOPE = AppId.make('service:user:deslop-scope.service')
const T3 = AppId.make('service:user:t3code.service')
const STASH = AppId.make('service:user:deslop-stash.service')

const snapshot = {
	errors: [],
	exposures: [],
	host: 'worker',
	items: Array.map(['deslop-gateway', 'deslop-scope', 't3code', 'deslop-stash'], name =>
		InventoryItem.make({
			active: true,
			id: ItemId.make(`user:${name}.service`),
			kind: 'service',
			name: `${name}.service`,
			running: true,
			state: 'running'
		})
	)
}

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
		apps: options.apps,
		cpu: options.cpu,
		measured: MINUTE,
		memoryTotal: 16 * GIB,
		memoryUsed: options.memoryUsed,
		since: DateTime.subtractDuration(time, STEP),
		step: STEP,
		storageUsed: options.storageUsed,
		time
	})
}

const earlier = sampleAt(2, {
	apps: Option.some([
		AppSample.make({cpu: Option.some(40), id: GATEWAY, memory: 200 * MIB}),
		AppSample.make({cpu: Option.some(10), id: T3, memory: 1200 * MIB}),
		AppSample.make({cpu: Option.some(2), id: SCOPE, memory: 400 * MIB}),
		AppSample.make({cpu: Option.none(), id: STASH, memory: 100 * MIB})
	]),
	cpu: Option.some(60),
	memoryUsed: 4 * GIB,
	storageUsed: Option.some(50 * GIB)
})

// Latest sample has gateway idle (absent) and t3code lower CPU, proving ranking uses window-weighted means instead of instant-only readings.
const latest = sampleAt(0, {
	apps: Option.some([
		AppSample.make({cpu: Option.some(6), id: T3, memory: 1000 * MIB}),
		AppSample.make({cpu: Option.some(4), id: SCOPE, memory: 400 * MIB}),
		AppSample.make({cpu: Option.none(), id: STASH, memory: 100 * MIB})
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

const history = {
	disks: [{total: 100 * GIB, used: 50 * GIB}],
	error: Option.none(),
	latest: Option.some(latest),
	load: [1.2, 0.8, 0.5],
	slots,
	stale: false,
	time: NOW
}

it('aggregates apps across the whole window rather than only the latest sample and respects cpu sort and limit without a synthetic other row', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({limit: 3, minutes: 60, sort: 'cpu'})
	const result = focusedResourceHistory({history, snapshot}, input)

	assert.strictEqual(result.host, 'worker')
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['gateway', 'T3 Code', 'scope'])
	assert.deepStrictEqual(result.apps[0]?.cpu, Option.some(20))
	assert.deepStrictEqual(result.apps[0]?.cpuMax, Option.some(40))
	assert.strictEqual(result.apps[0]?.mib, 100)
	assert.strictEqual(result.apps[0]?.mibMax, 200)
	assert.deepStrictEqual(result.apps[1]?.cpu, Option.some(8))
	assert.deepStrictEqual(result.apps[1]?.cpuMax, Option.some(10))
	assert.strictEqual(result.apps[1]?.mib, 1100)
	assert.strictEqual(result.apps[1]?.mibMax, 1200)
	assert.deepStrictEqual(
		result.cpuPct,
		MetricSummary.make({
			last: Option.some(20),
			max: Option.some(60),
			// The middle of the minute it is the average of.
			maxAt: Option.some(DateTime.subtract(NOW, {seconds: 150})),
			mean: Option.some(40),
			min: Option.some(20),
			samples: 2
		})
	)
})

it('defaults to 60 minutes, memory sort and limit 10', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({})
	assert.strictEqual(Duration.toMinutes(input.minutes), 60)
	assert.strictEqual(input.sort, 'memory')
	assert.strictEqual(input.limit, 10)

	const result = focusedResourceHistory({history, snapshot}, input)
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['T3 Code', 'scope', 'gateway', 'stash'])
})

it('filters by app substring', () => {
	const input = Schema.decodeSync(ResourceHistoryInput)({app: 'GATE', minutes: 60})
	assert.deepStrictEqual(Array.map(focusedResourceHistory({history, snapshot}, input).apps, Struct.get('name')), [
		'gateway'
	])
})

it('keeps unread CPU below zero CPU when sorting by cpu', () => {
	const zeroCpuSample = sampleAt(0, {
		apps: Option.some([
			AppSample.make({cpu: Option.some(0), id: SCOPE, memory: 50 * MIB}),
			AppSample.make({cpu: Option.none(), id: STASH, memory: 500 * MIB})
		]),
		cpu: Option.some(1),
		memoryUsed: 2 * GIB,
		storageUsed: Option.none()
	})
	const read = {
		disks: [],
		error: Option.some('Partial sample'),
		latest: Option.some(zeroCpuSample),
		load: [],
		slots: [...Array.makeBy(59, () => Option.none<Sample>()), Option.some(zeroCpuSample)],
		stale: true,
		time: NOW
	}
	const result = focusedResourceHistory(
		{history: read, snapshot},
		Schema.decodeSync(ResourceHistoryInput)({minutes: 60, sort: 'cpu'})
	)
	assert.deepStrictEqual(Array.map(result.apps, Struct.get('name')), ['scope', 'stash'])
	assert.deepStrictEqual(result.error, Option.some('Partial sample'))
	assert.deepStrictEqual(result.stale, Option.some(true))
})

it('weights partial machine slots by measured time and says what is used now from the newest reading alone', () => {
	const full = Sample.make(Struct.assign(earlier, {cpu: Option.some(1)}))
	const partial = Sample.make(Struct.assign(latest, {cpu: Option.some(61), measured: Duration.seconds(1)}))
	const read = Struct.assign(history, {
		latest: Option.some(
			Sample.make(
				Struct.assign(latest, {cpu: Option.some(90), memoryUsed: 15 * GIB, storageUsed: Option.some(99 * GIB)})
			)
		),
		slots: [Option.some(full), Option.some(partial)]
	})
	const result = focusedResourceHistory({history: read, snapshot}, Schema.decodeSync(ResourceHistoryInput)({}))
	assert.deepEqual(result.cpuPct.mean, Option.some(2))
	assert.deepEqual(
		Option.map(result.now, now => [now.cpuPct, now.diskGiB, now.memoryGiB]),
		Option.some([Option.some(90), Option.some(99), 15])
	)
	assert.deepEqual([result.memoryPct.last, result.memoryPct.max], [Option.some(93.8), Option.some(93.8)])
})

it('breaks apparent ties on unrounded readings before limiting the result', () => {
	const close = Sample.make(
		Struct.assign(latest, {
			apps: Option.some([
				AppSample.make({cpu: Option.some(1.04), id: GATEWAY, memory: MIB}),
				AppSample.make({cpu: Option.some(0.96), id: SCOPE, memory: 500 * MIB})
			])
		})
	)
	const input = Schema.decodeSync(ResourceHistoryInput)({limit: 1, minutes: 60, sort: 'cpu'})
	assert.strictEqual(
		focusedResourceHistory({history: Struct.assign(history, {slots: [Option.some(close)]}), snapshot}, input).apps[0]
			?.name,
		'gateway'
	)
})
