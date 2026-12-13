import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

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
	temporality: MetricTemporality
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
export function counterDelta(points: readonly NumberSnapshot[], cutoff: number, temporality: MetricTemporality) {
	return Number.sumAll(Array.map(counterSteps(points, cutoff, temporality), step => step.value))
}

function sameBounds(left: readonly number[], right: readonly number[]) {
	return left.length === right.length && Array.every(left, (value, index) => value === right[index])
}

// Turns one series' histogram snapshots into non-empty per-interval deltas after `cutoff`, avoiding cumulative double-counting.
export function histogramDeltas(
	points: readonly HistogramSnapshot[],
	cutoff: number,
	temporality: MetricTemporality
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

// A sender's open bucket contributes at the next greater bound, or falls back to max.
type Bucket = {count: number; overflow: number}

export function histogram() {
	const buckets = MutableHashMap.empty<number, Bucket>()
	const totals = {count: 0, max: -Infinity, min: Infinity, sum: 0}
	function bucketAt(bound: number) {
		return pipe(
			buckets,
			MutableHashMap.get(bound),
			Option.getOrElse(() => {
				const bucket = {count: 0, overflow: 0}
				MutableHashMap.set(buckets, bound, bucket)
				return bucket
			})
		)
	}
	function addTotals(values: typeof totals) {
		totals.count += values.count
		totals.sum += values.sum
		totals.max = Number.max(totals.max, values.max)
		totals.min = Number.min(totals.min, values.min)
	}
	return {
		add(snapshot: HistogramSnapshot) {
			addTotals(snapshot)
			const remaining = Array.reduce(snapshot.bounds, snapshot.count, (rest, bound, index) => {
				const value = snapshot.buckets[index] ?? 0
				bucketAt(bound).count += value
				return rest - value
			})
			const last = snapshot.bounds[snapshot.bounds.length - 1]
			if (last !== undefined) bucketAt(last).overflow += remaining
		},
		buckets,
		merge(other: {buckets: typeof buckets; totals: typeof totals}) {
			addTotals(other.totals)
			for (const entry of other.buckets) {
				const target = bucketAt(entry[0])
				target.count += entry[1].count
				target.overflow += entry[1].overflow
			}
		},
		totals
	}
}

export function histogramFigures(distribution: ReturnType<typeof histogram>) {
	if (distribution.totals.count === 0) return {count: 0, max: 0, min: 0, p50: 0, p95: 0, sum: 0}
	const cumulative = {count: 0, median: false}
	const figures = {
		count: distribution.totals.count,
		max: distribution.totals.max,
		min: distribution.totals.min,
		p50: distribution.totals.max,
		p95: distribution.totals.max,
		sum: distribution.totals.sum
	}
	for (const entry of Array.sortWith(distribution.buckets, pair => pair[0], Number.Order)) {
		const bound = entry[0]
		const bucket = entry[1]
		cumulative.count += bucket.count
		if (!cumulative.median && cumulative.count >= Math.ceil(distribution.totals.count * 0.5)) {
			figures.p50 = bound
			cumulative.median = true
		}
		if (cumulative.count >= Math.ceil(distribution.totals.count * 0.95)) {
			figures.p95 = bound
			break
		}
		cumulative.count += bucket.overflow
	}
	return figures
}

export function histogramState(snapshots: readonly HistogramSnapshot[], cutoff: number) {
	const state = histogram()
	for (const snapshot of snapshots) {
		if (snapshot.time > cutoff && snapshot.count > 0) state.add(snapshot)
	}
	return histogramFigures(state)
}

export function mergeHistograms(states: readonly ReturnType<typeof histogram>[]) {
	const merged = histogram()
	for (const state of states) merged.merge(state)
	return histogramFigures(merged)
}
