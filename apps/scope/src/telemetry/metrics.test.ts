import {assert, it} from '@effect/vitest'

import {Array, Number, Schema, pipe} from 'effect'

import type {HistogramSnapshot, NumberSnapshot} from './metrics.ts'
import {counterDelta, histogramDeltas, histogramState} from './metrics.ts'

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
		max: Array.reduce(observations, first, Number.max),
		min: Array.reduce(observations, first, Number.min),
		sum: Number.sumAll(observations),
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
	assert.strictEqual(counterDelta(points, cutoff, 2), referenceCumulativeDelta(points, cutoff))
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
	assert.strictEqual(counterDelta(points, cutoff, 1), expected)
	return true
})

it.prop('splits a counter window at any point without changing the total', [CounterInput], args => {
	const points = cumulativeSeries(args[0])
	const split = points[Math.floor(points.length / 2)]?.time ?? 0
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * split)
	const before = counterDelta(
		Array.filter(points, point => point.time <= split),
		cutoff,
		2
	)
	assert.strictEqual(before + counterDelta(points, split, 2), counterDelta(points, cutoff, 2))
	return true
})

it.prop('ignores a retried cumulative snapshot and adds a restart cleanly', [CounterInput], args => {
	const points = cumulativeSeries(args[0])
	const last = points[points.length - 1]
	if (last === undefined) return true
	const cutoff = Math.floor((args[0].cutoffRatio / 100) * last.time)
	assert.strictEqual(counterDelta([...points, last], cutoff, 2), counterDelta(points, cutoff, 2))
	if (last.value > 0) {
		const restart = {time: last.time + 1, value: last.value - 1}
		assert.strictEqual(counterDelta([...points, restart], cutoff, 2), counterDelta(points, cutoff, 2) + restart.value)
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
		assert.strictEqual(state.sum, Number.sumAll(all))
		assert.strictEqual(state.min, lowest)
		assert.strictEqual(state.max, highest)
		assert.strictEqual(state.p50, referencePercentile(all, 0.5))
		assert.strictEqual(state.p95, referencePercentile(all, 0.95))
		assert.ok(state.p95 >= state.p50)
		return true
	}
)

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
		const expected = histogramState([histogramSnapshot(windowObservations, bounds, 25)], 10)
		assert.strictEqual(fromCumulative.count, windowObservations.length)
		assert.strictEqual(fromCumulative.sum, Number.sumAll(windowObservations))
		assert.strictEqual(fromCumulative.p50, expected.p50)
		assert.strictEqual(fromCumulative.p95, expected.p95)
		return true
	}
)

it('places overflow at the next merged bound and falls back to max above the last bound', () => {
	const first = histogramSnapshot([2, 3, 4], [1], 10)
	const second = histogramSnapshot([9], [5], 20)
	const merged = histogramState([first, second], 0)
	assert.deepStrictEqual([merged.p50, merged.p95], [5, 9])
})
