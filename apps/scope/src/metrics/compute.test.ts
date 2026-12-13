import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, pipe} from 'effect'

import {detailOf, listOf, seriesOf} from './compute.ts'
import type {MetricRow} from './compute.ts'

import {AppName, ServiceName} from '#telemetry/contract.ts'

const query = {app: AppName.make('stash'), name: 'active'}

function gauge(metric: number, time: number, value: number) {
	return {
		attributes: {method: 'read'},
		bounds: [],
		buckets: [],
		count: Option.none(),
		kind: 1,
		max: Option.none(),
		metric,
		min: Option.none(),
		monotonic: false,
		name: query.name,
		resource: metric,
		runtime: 'server',
		service: ServiceName.make('stash-server'),
		sum: Option.none(),
		temporality: 2,
		time: DateTime.makeUnsafe(time),
		unit: '1',
		value: Option.some(value)
	} satisfies MetricRow
}

it('uses the newest gauge per label and only fills slots with a reading', () => {
	const series = seriesOf([gauge(1, 21, 1), gauge(2, 0, 99), gauge(2, 1, 4), gauge(2, 5, 6), gauge(2, 20, 7)], 0)
	const detail = detailOf(series, query, 0, 10)
	assert.deepStrictEqual([detail.count, detail.min, detail.max, detail.latest], [4, 1, 7, 1])
	assert.strictEqual(listOf(series).metrics[0]?.value, 1)
	assert.strictEqual(detail.labels[0]?.values[0]?.figure, 1)
	assert.deepStrictEqual(
		pipe(
			detail.points,
			Array.take(4),
			Array.map(point => point.value)
		),
		[6, 0, 1, 0]
	)
})

it('subtracts the baseline, skips repeats and counts a reset once in its own slot', () => {
	const rows = Array.map([9, 10, 10, 3, 5], (count, index) => ({
		...gauge(1, index * 5, 0),
		bounds: [1, 5],
		buckets: [0, count, 0],
		count: Option.some(count),
		kind: 2 as const,
		sum: Option.some(4 * count)
	}))
	const series = seriesOf(rows, 0)
	const detail = detailOf(series, query, 0, 10)
	assert.deepStrictEqual([detail.count, detail.total, detail.p50, detail.p95], [6, 24, 5, 5])
	assert.strictEqual(listOf(series).metrics[0]?.value, 5)
	assert.strictEqual(detail.labels[0]?.values[0]?.count, 6)
	assert.deepStrictEqual(
		pipe(
			detail.points,
			Array.take(4),
			Array.map(point => point.value)
		),
		[5, 5, 5, 0]
	)
})

it('does not add retired labels from an older process to the latest gauge', () => {
	const old = {...gauge(1, 1, 50), attributes: {method: 'removed'}}
	const series = seriesOf([old, gauge(2, 11, 3)], 0)
	const detail = detailOf(series, query, 0, 10)
	assert.strictEqual(detail.latest, 3)
	assert.strictEqual(listOf(series).metrics[0]?.value, 3)
	assert.deepStrictEqual(
		pipe(
			detail.points,
			Array.take(3),
			Array.map(point => point.value)
		),
		[50, 3, 0]
	)
})
