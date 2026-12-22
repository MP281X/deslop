import {Array, MutableHashMap, Number, Option, Order, Record, String, Struct, Tuple, pipe} from 'effect'

import {MetricFigure} from '#metrics/contract.ts'
import type {MetricTemporality} from '#metrics/contract.ts'

export type NumberSnapshot = {readonly time: number; readonly value: number}

// One histogram point: its explicit bounds, one count per bucket and one past the last bound, and the extremes and sum its sender reported, each absent when it did not.
export type HistogramSnapshot = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: number
	readonly max: Option.Option<number>
	readonly min: Option.Option<number>
	readonly sum: Option.Option<number>
	readonly time: number
}

// How a sum's points add up: as reported for delta, by their change for cumulative. A monotone cumulative sum that falls was restarted, so its value counts in full; any other sum's fall is a real decrease.
export type SumShape = {readonly monotonic: boolean; readonly temporality: MetricTemporality}

// Each sum snapshot's contribution after `cutoff`.
export function counterSteps(
	points: readonly NumberSnapshot[],
	cutoff: number,
	shape: SumShape
): readonly NumberSnapshot[] {
	if (shape.temporality === 1) return Array.filter(points, point => point.time > cutoff)
	return pipe(
		points,
		Array.mapAccum(0, (previous, point) => {
			if (point.time <= cutoff) return Tuple.make(point.value, {time: point.time, value: 0})
			const change = shape.monotonic && point.value < previous ? point.value : point.value - previous
			return Tuple.make(point.value, {time: point.time, value: change})
		}),
		steps => Array.filter(steps[1], step => step.time > cutoff)
	)
}

// A sum's total change over `(cutoff, now]`, whether its sender exported delta intervals or cumulative totals.
export function counterDelta(points: readonly NumberSnapshot[], cutoff: number, shape: SumShape) {
	return Number.sumAll(Array.map(counterSteps(points, cutoff, shape), Struct.get('value')))
}

function sameBounds(left: readonly number[], right: readonly number[]) {
	return left.length === right.length && Array.every(left, (value, index) => value === right[index])
}

// A cumulative histogram never loses an observation, so any fall, or new bounds, means its sender started over.
function restarted(prior: HistogramSnapshot, point: HistogramSnapshot) {
	return (
		point.count < prior.count ||
		!sameBounds(prior.bounds, point.bounds) ||
		point.buckets.length !== prior.buckets.length ||
		Array.some(point.buckets, (value, index) => value < (prior.buckets[index] ?? 0))
	)
}

// Turns one series' histogram snapshots into non-empty per-interval deltas after `cutoff`, avoiding cumulative double-counting.
export function histogramDeltas(
	points: readonly HistogramSnapshot[],
	cutoff: number,
	temporality: MetricTemporality
): readonly HistogramSnapshot[] {
	if (temporality === 1) return Array.filter(points, point => point.time > cutoff && point.count > 0)
	return pipe(
		points,
		Array.mapAccum(Option.none<HistogramSnapshot>(), (previous, point) => {
			if (point.time <= cutoff) return Tuple.make(Option.some(point), Option.none<HistogramSnapshot>())
			const delta = Option.match(previous, {
				onNone: () => point,
				// A cumulative point's extremes cover the whole run, so an interval's own are known only where they moved.
				onSome: prior =>
					restarted(prior, point)
						? point
						: ({
								bounds: point.bounds,
								buckets: Array.map(point.buckets, (value, index) => value - (prior.buckets[index] ?? 0)),
								count: point.count - prior.count,
								max: Option.filter(point.max, max => Option.exists(prior.max, before => max > before)),
								min: Option.filter(point.min, min => Option.exists(prior.min, before => min < before)),
								sum: Option.zipWith(point.sum, prior.sum, (after, before) => after - before),
								time: point.time
							} satisfies HistogramSnapshot)
			})
			return Tuple.make(
				Option.some(point),
				Option.liftPredicate(delta, interval => interval.count > 0)
			)
		}),
		result => Array.getSomes(result[1])
	)
}

// Intervals that left their extremes out add up bucket by bucket, so a slot keeps one of them for each set of bounds.
export function condensed(deltas: readonly HistogramSnapshot[]) {
	return pipe(
		deltas,
		Array.groupBy(delta =>
			Option.isSome(delta.max) || Option.isSome(delta.min)
				? `${delta.time}`
				: pipe([delta.buckets.length, ...delta.bounds], Array.map(String.String), Array.join(','))
		),
		Record.values,
		Array.map(group =>
			Array.reduce(Array.tailNonEmpty(group), group[0], (sum, delta) => ({
				...sum,
				buckets: Array.zipWith(sum.buckets, delta.buckets, Number.sum),
				count: sum.count + delta.count,
				sum: Option.zipWith(sum.sum, delta.sum, Number.sum)
			}))
		)
	)
}

// Whether a bound bounds anything.
function finite(value: number) {
	return Math.abs(value) !== Infinity
}

// One bucket of observations, each in `(lower, upper]`; an infinite side is one nothing bounds.
type Interval = {readonly count: number; readonly lower: number; readonly upper: number}

// What a distribution adds up: the greatest and least reported extremes, and how far a snapshot that did not report one could reach.

// A snapshot's buckets as intervals, narrowed by the extremes it reported. Observations its buckets do not account for may lie anywhere.
function intervalsOf(snapshot: HistogramSnapshot) {
	const floor = Option.getOrElse(snapshot.min, () => -Infinity)
	const ceiling = Option.getOrElse(snapshot.max, () => Infinity)
	const counted = Array.isReadonlyArrayEmpty(snapshot.buckets) ? [] : snapshot.buckets
	const unaccounted = snapshot.count - Number.sumAll(counted)
	return Array.filter(
		[
			...Array.map(counted, (count, index) => {
				const lower = Number.max(snapshot.bounds[Number.decrement(index)] ?? -Infinity, floor)
				return {
					count,
					lower,
					upper: Number.clamp(snapshot.bounds[index] ?? Infinity, {maximum: Number.max(lower, ceiling), minimum: lower})
				}
			}),
			{count: unaccounted, lower: floor, upper: Number.max(floor, ceiling)}
		],
		interval => interval.count > 0
	)
}

export function histogram() {
	const intervals = MutableHashMap.empty<[number, number], Interval>()
	const totals = {ceiling: -Infinity, count: 0, floor: Infinity, max: -Infinity, min: Infinity, sum: Option.some(0)}
	function addInterval(interval: Interval) {
		const key = Tuple.make(interval.lower, interval.upper)
		pipe(
			intervals,
			MutableHashMap.get(key),
			Option.match({
				onNone: () => MutableHashMap.set(intervals, key, interval),
				onSome: found => MutableHashMap.set(intervals, key, {...found, count: found.count + interval.count})
			})
		)
	}
	function addTotals(values: typeof totals) {
		totals.count += values.count
		totals.sum = Option.zipWith(totals.sum, values.sum, Number.sum)
		totals.max = Number.max(totals.max, values.max)
		totals.min = Number.min(totals.min, values.min)
		totals.ceiling = Number.max(totals.ceiling, values.ceiling)
		totals.floor = Number.min(totals.floor, values.floor)
	}
	return {
		add(snapshot: HistogramSnapshot) {
			if (snapshot.count <= 0) return
			const own = intervalsOf(snapshot)
			for (const interval of own) addInterval(interval)
			addTotals({
				ceiling: Option.isSome(snapshot.max)
					? -Infinity
					: Array.reduce(own, -Infinity, (most, interval) => Number.max(most, interval.upper)),
				count: snapshot.count,
				floor: Option.isSome(snapshot.min)
					? Infinity
					: Array.reduce(own, Infinity, (least, interval) => Number.min(least, interval.lower)),
				max: Option.getOrElse(snapshot.max, () => -Infinity),
				min: Option.getOrElse(snapshot.min, () => Infinity),
				sum: snapshot.sum
			})
		},
		intervals,
		merge(other: {readonly intervals: typeof intervals; readonly totals: typeof totals}) {
			addTotals(other.totals)
			for (const entry of other.intervals) addInterval(entry[1])
		},
		totals
	}
}

// The nearest-rank quantile the intervals allow: the least upper bound that holds its rank, else the greatest lower bound enough observations exceed; none when nothing bounds it.
function quantileOf(intervals: readonly Interval[], count: number, quantile: number, max: Option.Option<number>) {
	const rank = Number.max(1, Math.ceil(count * quantile))
	return Option.match(
		pipe(
			Array.sortWith(intervals, Struct.get('upper'), Number.Order),
			Array.mapAccum(0, (seen, interval) => [
				seen + interval.count,
				{seen: seen + interval.count, upper: interval.upper}
			]),
			result => Array.findFirst(result[1], entry => entry.seen >= rank),
			Option.map(Struct.get('upper')),
			Option.filter(finite)
		),
		{
			// No finite upper bound holds the rank: the greatest lower bound that enough observations reach.
			onNone: () =>
				pipe(
					Array.sortWith(intervals, Struct.get('lower'), Order.flip(Number.Order)),
					Array.mapAccum(0, (seen, interval) => [
						seen + interval.count,
						{lower: interval.lower, seen: seen + interval.count}
					]),
					result => Array.findFirst(result[1], entry => entry.seen >= Number.increment(count - rank)),
					Option.map(Struct.get('lower')),
					Option.filter(finite),
					Option.map(value => MetricFigure.make({atLeast: true, value}))
				),
			onSome: value =>
				Option.some(
					MetricFigure.make({
						atLeast: false,
						value: Option.match(max, {onNone: () => value, onSome: Number.min(value)})
					})
				)
		}
	)
}

// A distribution's figures; an extreme is known when every snapshot that left it out could not have reached past a reported one.
export function histogramFigures(distribution: ReturnType<typeof histogram>) {
	const max = Option.liftPredicate(
		distribution.totals.max,
		value => finite(value) && value >= distribution.totals.ceiling
	)
	const min = Option.liftPredicate(
		distribution.totals.min,
		value => finite(value) && value <= distribution.totals.floor
	)
	const intervals = Array.map(Array.fromIterable(distribution.intervals), entry => entry[1])
	const known = distribution.totals.count > 0
	return {
		count: distribution.totals.count,
		max,
		min,
		p50: known ? quantileOf(intervals, distribution.totals.count, 0.5, max) : Option.none<MetricFigure>(),
		p95: known ? quantileOf(intervals, distribution.totals.count, 0.95, max) : Option.none<MetricFigure>(),
		sum: known ? distribution.totals.sum : Option.none<number>()
	}
}

export function histogramState(snapshots: readonly HistogramSnapshot[], cutoff: number) {
	const state = histogram()
	for (const snapshot of snapshots) {
		if (snapshot.time > cutoff) state.add(snapshot)
	}
	return histogramFigures(state)
}

export function mergeHistograms(states: readonly ReturnType<typeof histogram>[]) {
	const merged = histogram()
	for (const state of states) merged.merge(state)
	return histogramFigures(merged)
}
