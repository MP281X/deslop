import {assert, it} from '@effect/vitest'

import {Array, MutableRef, Number, pipe} from 'effect'

import type {HistogramSnapshot, NumberSnapshot} from './metrics.ts'
import {counterDelta, histogramState} from './metrics.ts'

const SEEDS_50 = Array.range(1, 50)
const SEEDS_100 = Array.range(1, 100)
const SEEDS_200 = Array.range(1, 200)

// A small deterministic generator, so a failing case replays from its seed.
function seeded(seed: number) {
	const state = MutableRef.make(seed)
	return () => {
		const next = (MutableRef.get(state) * 1_664_525 + 1_013_903_223) % 4_294_967_296
		MutableRef.set(state, next)
		return next / 4_294_967_296
	}
}

function between(next: () => number, minimum: number, maximum: number) {
	return minimum + Math.floor(next() * (maximum - minimum + 1))
}

// A series of cumulative snapshots, with a restart now and then that drops the value back below its predecessor.
function counterSeries(next: () => number) {
	return pipe(
		Array.makeBy(between(next, 2, 24), () => ({
			gap: between(next, 1, 4),
			restart: next() < 0.2,
			rise: between(next, 0, 9)
		})),
		steps =>
			Array.mapAccum(steps, {time: 0, value: between(next, 0, 5) * 1000}, (state, step) => {
				const value = step.restart ? between(next, 0, Number.max(0, state.value - 1)) : state.value + step.rise
				const time = state.time + step.gap
				return [
					{time, value},
					{time, value}
				] as const
			})[1]
	)
}

// The delta, counted pairwise: the first point’s rise from its baseline, then each step’s rise, a restart’s whole value.
function referenceDelta(points: readonly NumberSnapshot[], cutoff: number) {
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
	return {
		bounds,
		buckets: Array.map(
			Array.range(0, bounds.length),
			index => (cumulative[index] ?? observations.length) - (cumulative[index - 1] ?? 0)
		),
		count: observations.length,
		max: Array.reduce(observations, 0, Number.max),
		min: Array.reduce(observations, observations[0] ?? 0, Number.min),
		sum: Number.sumAll(observations),
		time
	} satisfies HistogramSnapshot
}

// Nearest rank over the same observations, read from the sorted values instead of the buckets.
function referencePercentile(observations: readonly number[], quantile: number) {
	const sorted = Array.sort(observations, Number.Order)
	return sorted[Number.max(0, Math.ceil(quantile * sorted.length) - 1)] ?? 0
}

it('counts a counter’s rises over the window and a restart’s whole value, across seeds', () => {
	Array.forEach(SEEDS_200, seed => {
		const next = seeded(seed)
		const points = counterSeries(next)
		const last = points[points.length - 1]
		const cutoff = between(next, -1, last?.time ?? 0)
		assert.strictEqual(
			counterDelta(points, cutoff),
			referenceDelta(points, cutoff),
			pipe(
				points,
				Array.map(point => `${point.time}:${point.value}`),
				Array.join(' '),
				shown => `seed ${seed}, cutoff ${cutoff}, ${shown}`
			)
		)
	})
})

it('splits a counter window at any snapshot and still counts the same total', () => {
	Array.forEach(SEEDS_100, seed => {
		const next = seeded(seed)
		const points = counterSeries(next)
		const split = points[between(next, 0, points.length - 1)]?.time ?? 0
		const cutoff = between(next, -1, split)
		const before = counterDelta(
			Array.filter(points, point => point.time <= split),
			cutoff
		)
		assert.strictEqual(before + counterDelta(points, split), counterDelta(points, cutoff), `seed ${seed}`)
	})
})

it('adds exactly a later rise or restart, and nothing for a retried snapshot', () => {
	Array.forEach(SEEDS_100, seed => {
		const next = seeded(seed)
		const points = counterSeries(next)
		const last = points[points.length - 1]
		if (last === undefined) return
		const cutoff = between(next, -1, last.time)
		assert.strictEqual(counterDelta([...points, last], cutoff), counterDelta(points, cutoff), `retry ${seed}`)
		const restart = {time: last.time + 1, value: between(next, 0, Number.max(0, last.value - 1))}
		assert.strictEqual(
			counterDelta([...points, restart], cutoff),
			counterDelta(points, cutoff) + restart.value,
			`restart ${seed}`
		)
	})
})

it('merges histograms with different bounds and keeps their observations’ nearest-rank percentiles', () => {
	Array.forEach(SEEDS_100, seed => {
		const next = seeded(seed)
		const observations = Array.makeBy(between(next, 1, 20), () => between(next, 0, 40))
		const observationsB = Array.makeBy(between(next, 1, 20), () => between(next, 0, 40))
		// Each observation sits on a bound of its own snapshot, so the merged buckets keep its value exactly.
		const snapshotA = histogramSnapshot(observations, Array.sort(Array.dedupe(observations), Number.Order), 10)
		const snapshotB = histogramSnapshot(observationsB, Array.sort(Array.dedupe(observationsB), Number.Order), 20)
		const state = histogramState([snapshotA, snapshotB], 0)
		const all = [...observations, ...observationsB]
		assert.strictEqual(state.count, all.length, `count, seed ${seed}`)
		assert.strictEqual(state.p50, referencePercentile(all, 0.5), `p50, seed ${seed}`)
		assert.strictEqual(state.p95, referencePercentile(all, 0.95), `p95, seed ${seed}`)
		assert.ok(state.p95 >= state.p50, `order, seed ${seed}`)
	})
})

it('adds two snapshots at the same bounds just as one snapshot of both', () => {
	Array.forEach(SEEDS_100, seed => {
		const next = seeded(seed)
		const bounds = [5, 10, 25, 100]
		const firstObservations = Array.makeBy(between(next, 1, 12), () => between(next, 0, 100))
		const secondObservations = Array.makeBy(between(next, 1, 12), () => between(next, 0, 100))
		const apart = histogramState(
			[histogramSnapshot(firstObservations, bounds, 10), histogramSnapshot(secondObservations, bounds, 20)],
			0
		)
		const together = histogramState([histogramSnapshot([...firstObservations, ...secondObservations], bounds, 30)], 0)
		assert.deepStrictEqual(apart, together, `seed ${seed}`)
	})
})

it('ignores the snapshots at or before the cutoff', () => {
	Array.forEach(SEEDS_50, seed => {
		const next = seeded(seed)
		const bounds = [1, 2, 3, 4, 5]
		const early = histogramSnapshot(
			Array.makeBy(between(next, 1, 10), () => between(next, 0, 5)),
			bounds,
			5
		)
		const late = histogramSnapshot(
			Array.makeBy(between(next, 1, 10), () => between(next, 0, 5)),
			bounds,
			15
		)
		const state = histogramState([early, late], 10)
		const expected = histogramState([late], 0)
		assert.strictEqual(state.count, expected.count, `count, seed ${seed}`)
		assert.strictEqual(state.sum, expected.sum, `sum, seed ${seed}`)
		assert.deepStrictEqual(
			{count: state.count, p50: state.p50, p95: state.p95},
			{count: expected.count, p50: expected.p50, p95: expected.p95},
			`seed ${seed}`
		)
	})
})
