import {assert, it} from '@effect/vitest'

import {Array, Number, Option, Schema, pipe} from 'effect'

import type {HistogramSnapshot, NumberSnapshot, Quantile} from './metrics.ts'
import {counterDelta, histogram, histogramDeltas, histogramFigures, histogramState, mergeHistograms} from './metrics.ts'

const MONOTONE = {monotonic: true, temporality: 2} as const

type Step = typeof Step.Type
const Step = Schema.Struct({
	gap: Schema.Int.check(Schema.isBetween({maximum: 4, minimum: 1})),
	restart: Schema.Boolean,
	rise: Schema.Int.check(Schema.isBetween({maximum: 9, minimum: 0}))
})

type CounterInput = typeof CounterInput.Type
const CounterInput = Schema.Struct({
	cutoffRatio: Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 0})),
	initial: Schema.Int.check(Schema.isBetween({maximum: 5000, minimum: 0})),
	steps: Schema.Array(Step).check(Schema.isMinLength(2), Schema.isMaxLength(20))
})

type Observations = typeof Observations.Type
const Observations = Schema.Array(Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 1}))).check(
	Schema.isMinLength(1),
	Schema.isMaxLength(20)
)

function cumulativeSeries(input: CounterInput) {
	return Array.mapAccum(input.steps, {time: 0, value: input.initial}, (state, step) => {
		const value = step.restart ? step.rise % Number.max(1, state.value) : state.value + step.rise
		const time = state.time + step.gap
		return [
			{time, value},
			{time, value}
		] as const
	})[1]
}

// Pairwise reference for cumulative counters: first rise from baseline, then each step's rise or full restart value.
function referenceCumulativeDelta(points: readonly NumberSnapshot[], cutoff: number) {
	const after = Array.filter(points, point => point.time > cutoff)
	const first = after[0]
	if (first === undefined) return 0
	const baseline = Array.reduce(points, 0, (value, point) => (point.time <= cutoff ? point.value : value))
	return (
		(first.value >= baseline ? first.value - baseline : first.value) +
		pipe(
			Array.zip(after, Array.drop(after, 1)),
			Array.map(pair => (pair[1].value >= pair[0].value ? pair[1].value - pair[0].value : pair[1].value)),
			Number.sumAll
		)
	)
}

function histogramSnapshot(observations: readonly number[], bounds: readonly number[], time: number) {
	const cumulative = Array.map(bounds, bound => Array.countBy(observations, observation => observation <= bound))
	const first = observations[0] ?? 0
	return {
		bounds,
		buckets: Array.map(
			Array.range(0, bounds.length),
			index => (cumulative[index] ?? observations.length) - (cumulative[index - 1] ?? 0)
		),
		count: observations.length,
		max: Option.some(Array.reduce(observations, first, Number.max)),
		min: Option.some(Array.reduce(observations, first, Number.min)),
		sum: Option.some(Number.sumAll(observations)),
		time
	} satisfies HistogramSnapshot
}

// Nearest rank over sorted raw observations.
function referencePercentile(observations: readonly number[], quantile: number) {
	const sorted = Array.sort(observations, Number.Order)
	return sorted[Number.max(0, Math.ceil(quantile * sorted.length) - 1)] ?? 0
}

it.prop('counts cumulative counter rises and restarts accurately across arbitrary windows', [CounterInput], args => {
	const points = cumulativeSeries(args[0])
	const maxTime = points[points.length - 1]?.time ?? 0
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * maxTime)
	assert.strictEqual(counterDelta(points, cutoff, MONOTONE), referenceCumulativeDelta(points, cutoff))
	return true
})

it.prop('sums delta counter intervals strictly after cutoff', [CounterInput], args => {
	const points = Array.mapAccum(args[0].steps, 0, (time, step) => {
		const next = time + step.gap
		return [next, {time: next, value: step.rise}] as const
	})[1]
	const maxTime = points[points.length - 1]?.time ?? 0
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * maxTime)
	const expected = Number.sumAll(
		pipe(
			points,
			Array.filter(point => point.time > cutoff),
			Array.map(point => point.value)
		)
	)
	assert.strictEqual(counterDelta(points, cutoff, {monotonic: true, temporality: 1}), expected)
	return true
})

it.prop('splits a counter window at any point without changing the total', [CounterInput], args => {
	const points = cumulativeSeries(args[0])
	const split = points[Math.floor(points.length / 2)]?.time ?? 0
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * split)
	const before = counterDelta(
		Array.filter(points, point => point.time <= split),
		cutoff,
		MONOTONE
	)
	assert.strictEqual(before + counterDelta(points, split, MONOTONE), counterDelta(points, cutoff, MONOTONE))
	return true
})

it.prop('ignores a retried cumulative snapshot and adds a restart cleanly', [CounterInput], args => {
	const points = cumulativeSeries(args[0])
	const last = points[points.length - 1]
	if (last === undefined) return true
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * last.time)
	assert.strictEqual(counterDelta([...points, last], cutoff, MONOTONE), counterDelta(points, cutoff, MONOTONE))
	if (last.value > 0) {
		const restart = {time: last.time + 1, value: last.value - 1}
		assert.strictEqual(
			counterDelta([...points, restart], cutoff, MONOTONE),
			counterDelta(points, cutoff, MONOTONE) + restart.value
		)
	}
	return true
})

it.prop(
	'merges delta histograms with different bounds while preserving count, min, max, sum and percentiles',
	[Observations, Observations],
	args => {
		const first = args[0]
		const second = args[1]
		const snapshotA = histogramSnapshot(first, Array.sort(Array.dedupe(first), Number.Order), 10)
		const snapshotB = histogramSnapshot(second, Array.sort(Array.dedupe(second), Number.Order), 20)
		const state = histogramState(histogramDeltas([snapshotA, snapshotB], 0, 1), 0)
		const all = [...first, ...second]
		const lowest = Array.reduce(all, all[0] ?? 0, Number.min)
		const highest = Array.reduce(all, all[0] ?? 0, Number.max)
		assert.strictEqual(state.count, all.length)
		assert.deepStrictEqual(
			[state.sum, state.min, state.max, state.p50, state.p95],
			[
				Option.some(Number.sumAll(all)),
				Option.some(lowest),
				Option.some(highest),
				Option.some({atLeast: false, value: referencePercentile(all, 0.5)}),
				Option.some({atLeast: false, value: referencePercentile(all, 0.95)})
			]
		)
		return true
	}
)

// A percentile its buckets bound: from above, no lower than the true one and no higher than the bucket bound alone gives.
function boundsFromAbove(found: Option.Option<Quantile>, ceiling: Option.Option<Quantile>, reference: number) {
	const value = Option.getOrThrow(found)
	assert.isFalse(value.atLeast)
	assert.isTrue(Number.between(value.value, {maximum: Option.getOrThrow(ceiling).value, minimum: reference}))
}

it.prop(
	'subtracts consecutive cumulative histogram snapshots instead of double-counting observations',
	[Observations, Observations, Observations],
	args => {
		const bounds = [5, 10, 25, 50, 100]
		const before = args[0]
		const step1 = args[1]
		const step2 = args[2]
		const snapshots = [
			histogramSnapshot(before, bounds, 5),
			histogramSnapshot([...before, ...step1], bounds, 15),
			histogramSnapshot([...before, ...step1, ...step2], bounds, 25)
		]
		const windowObservations = [...step1, ...step2]
		const fromCumulative = histogramState(histogramDeltas(snapshots, 10, 2), 10)
		// A cumulative point's extremes cover the run, so the window's are known only where they moved; any it does know are the window's own, and its percentiles still bound the true ones.
		const unclamped = histogramState(
			[{...histogramSnapshot(windowObservations, bounds, 25), max: Option.none(), min: Option.none()}],
			10
		)
		assert.strictEqual(fromCumulative.count, windowObservations.length)
		assert.deepStrictEqual(fromCumulative.sum, Option.some(Number.sumAll(windowObservations)))
		assert.isTrue(
			Option.isNone(fromCumulative.max) ||
				Option.contains(fromCumulative.max, Array.reduce(windowObservations, -Infinity, Number.max))
		)
		assert.isTrue(
			Option.isNone(fromCumulative.min) ||
				Option.contains(fromCumulative.min, Array.reduce(windowObservations, Infinity, Number.min))
		)
		boundsFromAbove(fromCumulative.p50, unclamped.p50, referencePercentile(windowObservations, 0.5))
		boundsFromAbove(fromCumulative.p95, unclamped.p95, referencePercentile(windowObservations, 0.95))
		return true
	}
)

it('bounds overflow by each sender’s greatest observation, merged across different bounds', () => {
	const first = histogramSnapshot([2, 3, 4], [1], 10)
	const second = histogramSnapshot([9], [5], 20)
	const merged = histogramState([first, second], 0)
	assert.deepStrictEqual(
		[merged.p50, merged.p95],
		[Option.some({atLeast: false, value: 4}), Option.some({atLeast: false, value: 9})]
	)
})

// A delta interval as Effect's exporter sends every one after the first: buckets, count and sum, no extremes.
function withoutExtremes(snapshot: HistogramSnapshot) {
	return {...snapshot, max: Option.none(), min: Option.none()}
}

it('keeps omitted delta extremes unknown instead of zero, and known where the buckets settle them', () => {
	const reported = histogramSnapshot([40, 60], [10, 50, 100], 10)
	const bare = withoutExtremes(histogramSnapshot([3, 7], [10, 50, 100], 20))
	// The bare interval lies at or below 10, under the reported greatest, so only that one is settled.
	const state = histogramState(histogramDeltas([reported, bare], 0, 1), 0)
	assert.deepStrictEqual([state.max, state.min, state.count], [Option.some(60), Option.none(), 4])
	const alone = histogramState([bare], 0)
	assert.deepStrictEqual(
		[alone.max, alone.min, alone.p95],
		[Option.none(), Option.none(), Option.some({atLeast: false, value: 10})]
	)
})

it('reports an overflow percentile without a greatest observation as at least the last bound', () => {
	const state = histogramState([withoutExtremes(histogramSnapshot([3, 700, 800, 900], [10, 100], 5))], 0)
	assert.deepStrictEqual(
		[state.p50, state.p95, state.max],
		[Option.some({atLeast: true, value: 100}), Option.some({atLeast: true, value: 100}), Option.none()]
	)
	const bucketless = histogramState([{...withoutExtremes(histogramSnapshot([5], [], 5)), buckets: []}], 0)
	assert.deepStrictEqual([bucketless.count, bucketless.p95, bucketless.sum], [1, Option.none(), Option.some(5)])
})

it('keeps an unknown sum unknown when distributions merge', () => {
	const known = histogram()
	known.add(histogramSnapshot([1, 2], [5], 1))
	const unknown = histogram()
	unknown.add({...histogramSnapshot([3], [5], 2), sum: Option.none()})
	assert.deepStrictEqual(
		[histogramFigures(known).sum, mergeHistograms([known, unknown]).sum],
		[Option.some(3), Option.none()]
	)
})

it('reads a cumulative bucket that fell as a restart, and a raised greatest observation as the interval’s own', () => {
	const bounds = [10, 100]
	const start = histogramSnapshot([5, 50], bounds, 1)
	const deltas = histogramDeltas(
		[start, histogramSnapshot([5, 50, 500], bounds, 2), histogramSnapshot([50, 50, 60], bounds, 3)],
		0,
		2
	)
	assert.deepStrictEqual(
		Array.map(deltas, delta => [delta.count, delta.buckets, delta.max]),
		[
			[2, [1, 1, 0], Option.some(50)],
			[1, [0, 0, 1], Option.some(500)],
			[3, [0, 3, 0], Option.some(60)]
		]
	)
	assert.deepStrictEqual(
		Array.map(histogramDeltas([start, histogramSnapshot([5, 50, 7], bounds, 4)], 1, 2), delta => [
			delta.count,
			delta.max,
			delta.min
		]),
		[[1, Option.none(), Option.none()]]
	)
})

it('counts a non-monotone cumulative sum’s fall as a decrease, and a monotone one’s as a restart', () => {
	const points = [
		{time: 1, value: 10},
		{time: 2, value: 4},
		{time: 3, value: 6}
	]
	assert.deepStrictEqual(
		[counterDelta(points, 1, {monotonic: false, temporality: 2}), counterDelta(points, 1, MONOTONE)],
		[-4, 6]
	)
})
