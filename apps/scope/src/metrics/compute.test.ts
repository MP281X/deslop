import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Option, Record, Struct, pipe} from 'effect'

import {detailOf, failureOf, listOf, seriesOf, windowOf} from './compute.ts'
import type {MetricRow, MetricWindow} from './compute.ts'
import {MetricFigure} from './contract.ts'

import {AppName, ServiceName} from '#telemetry/contract.ts'

// Sixty slots of ten from the epoch, as the older cases read them.
const WINDOW: MetricWindow = {cutoff: 0, first: 0, now: 599, slot: 10, slots: 60}

const query = {app: AppName.make('stash'), name: 'active'}

function detailIn(series: ReturnType<typeof seriesOf>, window = WINDOW) {
	return Option.getOrThrow(detailOf(series, query, window, Option.none()))
}

function exact(value: number) {
	return Option.some(MetricFigure.make({atLeast: false, value}))
}

function gauge(metric: number, time: number, value: number) {
	return {
		attributes: {method: 'read'},
		bounds: [],
		buckets: [],
		count: Option.none(),
		identified: true,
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
	const detail = detailIn(series)
	assert.deepStrictEqual(
		[detail.count, detail.min, detail.max, detail.latest],
		[4, ...Array.map([1, 7, 1], Option.some)]
	)
	assert.deepStrictEqual(listOf(series).metrics[0]?.value, exact(1))
	assert.deepStrictEqual(detail.labels[0]?.values[0]?.figure, exact(1))
	assert.deepStrictEqual(pipe(detail.points, Array.take(4), Array.map(Struct.get('value'))), [6, 0, 1, 0])
})

it('charts one gauge across runs when a sender reorders its labels', () => {
	const labels = {method: 'read', status: 200}
	const reversed = pipe(labels, Record.toEntries, Array.reverse, Record.fromEntries)
	const series = seriesOf(
		[
			{...gauge(1, 1, 4), attributes: {nested: [labels], ...labels}},
			{...gauge(2, 5, 6), attributes: {...reversed, nested: [reversed]}}
		],
		0
	)
	assert.strictEqual(listOf(series).metrics[0]?.series, 1)
	assert.strictEqual(detailIn(series).points[0]?.value, 6)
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
	const detail = detailIn(series)
	assert.deepStrictEqual([detail.count, detail.total, detail.p50, detail.p95], [6, Option.some(24), exact(5), exact(5)])
	// The sender reported no extremes, and the buckets leave them open.
	assert.deepStrictEqual([detail.min, detail.max], [Option.none(), Option.none()])
	assert.deepStrictEqual(listOf(series).metrics[0]?.value, exact(5))
	assert.strictEqual(detail.labels[0]?.values[0]?.count, 6)
	assert.deepStrictEqual(pipe(detail.points, Array.take(4), Array.map(Struct.get('value'))), [5, 5, 5, 0])
})

it('does not add retired labels from an older process to the latest gauge', () => {
	const old = {...gauge(1, 1, 50), attributes: {method: 'removed'}}
	const series = seriesOf([old, gauge(2, 11, 3)], 0)
	const detail = detailIn(series)
	assert.deepStrictEqual(detail.latest, Option.some(3))
	assert.deepStrictEqual(listOf(series).metrics[0]?.value, exact(3))
	assert.deepStrictEqual(pipe(detail.points, Array.take(3), Array.map(Struct.get('value'))), [50, 3, 0])
})

it('reads one interval for the list and the detail, its partial leading slot included', () => {
	const day = 86_400_000
	const now = 1000 * day + 5 * 60_000
	const window = windowOf(now, day)
	// Older than the newest 59 slots, still inside the day.
	const series = seriesOf([gauge(1, now - day + 60_000, 42)], window.cutoff)
	const detail = detailIn(series, window)
	assert.deepStrictEqual([window.slots, window.first * window.slot <= window.cutoff], [61, true])
	assert.deepStrictEqual(
		[listOf(series).metrics[0]?.value, detail.count, detail.latest],
		[exact(42), 1, Option.some(42)]
	)
	assert.deepStrictEqual([detail.points[0]?.value, detail.points.length], [42, 61])
	// The chart's last slot is the current one.
	assert.strictEqual(Number.decrement(window.first + window.slots), Math.floor(now / window.slot))
})

it('keeps the stored kind for a range without points, and invents none', () => {
	const definition = Option.some({kind: 1 as const, monotonic: false, unit: '1'})
	assert.deepStrictEqual(
		Option.map(detailOf([], query, WINDOW, definition), detail => [detail.kind, detail.count, detail.points.length]),
		Option.some(['gauge', 0, 60])
	)
	assert.isTrue(Option.isNone(detailOf([], query, WINDOW, Option.none())))
})

it('leaves a gap for a gauge point stored without a value', () => {
	const detail = detailIn(seriesOf([gauge(1, 5, 3), {...gauge(1, 15, 0), value: Option.none()}], 0))
	assert.deepStrictEqual([detail.count, detail.latest, detail.points[1]?.value], [1, Option.some(3), 0])
})

it('classifies HTTP statuses by class, as text or number', () => {
	assert.deepStrictEqual(Array.map(['202', '206', 204, '503', 503, '5xx', '404', 'ok', 'error', 7, ''], failureOf), [
		...Array.map([false, false, false, true, true, true, true, false, true], Option.some),
		Option.none(),
		Option.none()
	])
})

it('marks a failure label failing only while the range saw new failures', () => {
	function counter(time: number, value: number) {
		return {...gauge(1, time, value), attributes: {status: 503}, kind: 0 as const}
	}
	const flat = seriesOf([counter(-5, 14), counter(5, 14), counter(15, 14)], 0)
	const rising = seriesOf([counter(-5, 14), counter(5, 14), counter(15, 15)], 0)
	const ok = seriesOf(
		[
			{...counter(-5, 14), attributes: {status: '206'}},
			{...counter(5, 20), attributes: {status: '206'}}
		],
		0
	)
	assert.deepStrictEqual(
		Array.map([flat, rising, ok], series => listOf(series).metrics[0]?.failing),
		[false, true, false]
	)
	const idle = seriesOf([{...gauge(1, 5, 0), attributes: {status: 'failed'}}], 0)
	const queued = seriesOf([{...gauge(1, 5, 2), attributes: {status: 'failed'}}], 0)
	assert.deepStrictEqual(
		Array.map([idle, queued], series => listOf(series).metrics[0]?.failing),
		[false, true]
	)
})

it('reads one kind per metric: an identified definition, else the newest, whichever arrived first', () => {
	const anonymous = {...gauge(2, 20, 0), identified: false, kind: 0 as const}
	const identified = gauge(1, 10, 5)
	for (const rows of [
		[anonymous, identified],
		[identified, anonymous]
	]) {
		assert.deepStrictEqual(
			Array.map(listOf(seriesOf(rows, 0)).metrics, metric => [metric.kind, metric.value]),
			[['gauge', exact(5)]]
		)
	}
	const older = {...identified, identified: false}
	assert.deepStrictEqual(Array.map(listOf(seriesOf([older, anonymous], 0)).metrics, Struct.get('kind')), ['counter'])
})

it('reads a histogram p95 past the last bound as a floor, and a gauge without a current reading as unknown', () => {
	const latency = {
		...gauge(1, 5, 0),
		bounds: [10, 100],
		buckets: [1, 0, 3],
		count: Option.some(4),
		kind: 2 as const,
		sum: Option.some(2403),
		temporality: 1 as const,
		value: Option.none()
	}
	const series = seriesOf([latency], 0)
	const detail = detailIn(series)
	const floor = Option.some(MetricFigure.make({atLeast: true, value: 100}))
	assert.deepStrictEqual([listOf(series).metrics[0]?.value, detail.p95, detail.max], [floor, floor, Option.none()])
	// The chart draws the floor.
	assert.strictEqual(detail.points[0]?.value, 100)
	const silent = seriesOf([gauge(1, -5, 4)], 0)
	assert.deepStrictEqual(
		[listOf(silent).metrics[0]?.value, detailIn(silent).latest, detailIn(silent).max],
		[Option.none(), Option.none(), Option.none()]
	)
})
