import {Array, Function, Number, Option, pipe} from 'effect'

import type {MetricTemporality} from '#metrics/contract.ts'

export type NumberSnapshot = {readonly time: number; readonly value: number}
export type HistogramSnapshot = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: number
	readonly max: number
	readonly min: number
	readonly sum: number
	readonly time: number
}

// Each counter snapshot's contribution after `cutoff`: delta points count as reported, cumulative points count their rise (or full value after a restart).
export function counterSteps(
	points: readonly NumberSnapshot[],
	cutoff: number,
	temporality: MetricTemporality = 2
): readonly NumberSnapshot[] {
	if (temporality === 1) {
		return Array.filter(points, point => point.time > cutoff)
	}
	return pipe(
		points,
		Array.mapAccum(0, (previous, point) => {
			if (point.time <= cutoff) return [point.value, {time: point.time, value: 0}] as const
			return [
				point.value,
				{time: point.time, value: point.value >= previous ? point.value - previous : point.value}
			] as const
		}),
		steps => Array.filter(steps[1], step => step.time > cutoff)
	)
}

// A counter's total change over `(cutoff, now]`, whether its sender exported delta intervals or cumulative totals.
export function counterDelta(points: readonly NumberSnapshot[], cutoff: number, temporality: MetricTemporality = 2) {
	return Number.sumAll(Array.map(counterSteps(points, cutoff, temporality), step => step.value))
}

function sameBounds(left: readonly number[], right: readonly number[]) {
	return left.length === right.length && Array.every(left, (value, index) => value === right[index])
}

// Turns one series' histogram snapshots into non-empty per-interval deltas after `cutoff`, avoiding cumulative double-counting.
export function histogramDeltas(
	points: readonly HistogramSnapshot[],
	cutoff: number,
	temporality: MetricTemporality = 2
): readonly HistogramSnapshot[] {
	if (temporality === 1) {
		return Array.filter(points, point => point.time > cutoff && point.count > 0)
	}
	return pipe(
		points,
		Array.mapAccum(Option.none<HistogramSnapshot>(), (previous, point) => {
			if (point.time <= cutoff) return [Option.some(point), Option.none<HistogramSnapshot>()] as const
			return [
				Option.some(point),
				Option.match(previous, {
					onNone: () => (point.count > 0 ? Option.some(point) : Option.none<HistogramSnapshot>()),
					onSome: prior => {
						if (
							point.count < prior.count ||
							!sameBounds(prior.bounds, point.bounds) ||
							point.buckets.length !== prior.buckets.length
						) {
							return point.count > 0 ? Option.some(point) : Option.none<HistogramSnapshot>()
						}
						const count = point.count - prior.count
						if (count <= 0) return Option.none<HistogramSnapshot>()
						return Option.some({
							bounds: point.bounds,
							buckets: Array.map(point.buckets, (value, index) => Number.max(0, value - (prior.buckets[index] ?? 0))),
							count,
							max: point.max,
							min: point.min,
							sum: Number.max(0, point.sum - prior.sum),
							time: point.time
						})
					}
				})
			] as const
		}),
		result => Array.getSomes(result[1])
	)
}

// A gauge reads its newest value over the range; its latest value stands when the range holds no snapshot.
export function gaugeState(points: readonly NumberSnapshot[], cutoff: number) {
	const values = pipe(
		points,
		Array.filter(point => point.time > cutoff),
		Array.map(point => point.value)
	)
	const latest = pipe(
		Array.last(points),
		Option.map(point => point.value),
		Option.getOrElse(Function.constant(0))
	)
	return {
		count: values.length,
		latest,
		max: Array.reduce(values, latest, Number.max),
		min: Array.reduce(values, latest, Number.min)
	}
}

type Cumulative = {readonly bounds: readonly number[]; readonly count: number; readonly cumulative: readonly number[]}

// The count under a bound in one histogram, read from the cumulative counts at its own bounds.
function cumulativeAt(histogram: Cumulative, bound: number) {
	if (histogram.count === 0) return 0
	return pipe(
		histogram.bounds,
		Array.findLastIndex(named => named <= bound),
		Option.match({
			onNone: Function.constant(0),
			onSome: index =>
				Option.match(Array.last(histogram.bounds), {
					onNone: Function.constant(histogram.count),
					onSome: last => (bound > last ? histogram.count : (histogram.cumulative[index] ?? 0))
				})
		})
	)
}

// The nearest-rank percentile of merged buckets: the first bound at or above the rank, else the greatest observation.
function bucketPercentile(
	histograms: readonly Cumulative[],
	count: number,
	bounds: readonly number[],
	quantile: number,
	max: number
) {
	if (count <= 0) return 0
	const rank = Number.max(0, Math.ceil(quantile * count) - 1)
	return pipe(
		Array.map(bounds, bound => Number.sumAll(Array.map(histograms, histogram => cumulativeAt(histogram, bound)))),
		Array.findFirstIndex(cumulative => cumulative > rank),
		Option.match({onNone: Function.constant(max), onSome: at => bounds[at] ?? max})
	)
}

export type HistogramState = {
	readonly count: number
	readonly max: number
	readonly min: number
	readonly p50: number
	readonly p95: number
	readonly sum: number
}

// The observations over the range as one histogram: their counts add, and the percentiles rest on merged buckets at every bound any snapshot names, so series with different boundaries still add up.
export function histogramState(snapshots: readonly HistogramSnapshot[], cutoff: number) {
	const over = Array.filter(snapshots, snapshot => snapshot.time > cutoff && snapshot.count > 0)
	const first = over[0]
	if (first === undefined) {
		return {count: 0, max: 0, min: 0, p50: 0, p95: 0, sum: 0} satisfies HistogramState
	}
	const own = Array.map(over, snapshot => ({
		bounds: snapshot.bounds,
		count: snapshot.count,
		cumulative: Array.mapAccum(snapshot.buckets, 0, (total, count) => {
			const next = total + count
			return [next, next] as const
		})[1]
	}))
	const bounds = pipe(
		Array.flatMap(over, snapshot => snapshot.bounds),
		Array.dedupe,
		Array.sort(Number.Order)
	)
	const count = Number.sumAll(Array.map(over, snapshot => snapshot.count))
	const max = Array.reduce(over, first.max, (most, snapshot) => Number.max(most, snapshot.max))
	return {
		count,
		max,
		min: Array.reduce(over, first.min, (least, snapshot) => Number.min(least, snapshot.min)),
		p50: bucketPercentile(own, count, bounds, 0.5, max),
		p95: bucketPercentile(own, count, bounds, 0.95, max),
		sum: Number.sumAll(Array.map(over, snapshot => snapshot.sum))
	} satisfies HistogramState
}
