import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option} from 'effect'

import {machineHistory, scrubTime} from './shared.ts'

import {Sample} from '#metrics/contract.ts'
import type {MachineHistory} from '#metrics/contract.ts'

const second = Duration.seconds(1)

function sample(at: number, change?: Partial<Sample>) {
	return Sample.make({
		apps: Option.none(),
		appsCoverage: Duration.zero,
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

function history(samples: readonly Sample[], disks: MachineHistory['disks']) {
	return {
		disks,
		error: Option.none(),
		load: [],
		samples,
		stale: false,
		time: DateTime.makeUnsafe(900_000)
	} satisfies MachineHistory
}

it('shares recorded times without filling per-track gaps or a missing measurement window', () => {
	const plot = machineHistory(
		history(
			[
				sample(200_000),
				sample(301_000),
				sample(304_000, {cpu: Option.none(), cpuCoverage: Duration.zero, storageUsed: Option.some(0)}),
				sample(305_000, {memoryCoverage: Duration.zero, storageCoverage: Duration.zero}),
				sample(500_000, {storageCoverage: Duration.millis(300)})
			],
			[
				{mount: '/', total: 400, used: 200},
				{mount: '/archive', total: 600, used: 200}
			]
		),
		'10m'
	)
	assert.strictEqual(plot.start, 300_000)
	assert.strictEqual(plot.latest, 500_000)
	assert.deepStrictEqual(
		Array.map(plot.series, track => [
			track.label,
			Array.map(track.points, point => [point.at, point.from, point.value])
		]),
		[
			[
				'CPU',
				[
					[301_000, 300_000, 40],
					[305_000, 304_000, 40],
					[500_000, 499_000, 40]
				]
			],
			[
				'RAM',
				[
					[301_000, 300_000, 50],
					[304_000, 303_000, 50],
					[500_000, 499_000, 50]
				]
			],
			[
				'Disk',
				[
					[301_000, 300_000, 15],
					[304_000, 303_000, 0],
					[500_000, 499_700, 15]
				]
			]
		]
	)
	assert.strictEqual(scrubTime(plot, 303_500), 304_000)
	assert.strictEqual(scrubTime(plot, 304_000), 304_000)
	assert.strictEqual(scrubTime(plot, 304_500), 305_000)
	assert.strictEqual(scrubTime(plot, 400_000), 400_000)
})

it('does not turn unread capacity into a zero-percent line or invent a latest sample', () => {
	const unread = machineHistory(history([sample(600_000, {cpuCoverage: Duration.zero, memoryTotal: 0})], []), '24h')
	assert.isUndefined(unread.latest)
	assert.deepStrictEqual(
		Array.map(unread.series, track => track.points),
		[[], [], []]
	)
})
