import {Array, Function, Number, Option, pipe} from 'effect'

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

// A counter only ever rises: a lower value is a restarted process, whose whole value counts then.
export function counterDelta(points: readonly NumberSnapshot[], cutoff: number) {
	const [, steps] = Array.mapAccum(points, 0, (previous, point) =>
		point.time <= cutoff
			? ([point.value, 0] as const)
			: ([point.value, point.value >= previous ? point.value - previous : point.value] as const)
	)
	return Number.sumAll(steps)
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
	const max = Array.match(values, {onEmpty: Function.constant(latest), onNonEmpty: Number.maxAll})
	const min = Array.match(values, {onEmpty: Function.constant(latest), onNonEmpty: Number.minAll})
	return {count: values.length, latest, max, min}
}

type Cumulative = {readonly bounds: readonly number[]; readonly count: number; readonly cumulative: readonly number[]}

// One histogram's bucket counts as cumulative counts at its own bounds.
function cumulativeOf(snapshot: HistogramSnapshot): Cumulative {
	return {
		bounds: snapshot.bounds,
		count: snapshot.count,
		cumulative: Array.mapAccum(snapshot.buckets, 0, (total, count) => {
			const next = total + count
			return [next, next] as const
		})[1]
	}
}

function cumulativeAt(histogram: Cumulative, bound: number) {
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

// Merged buckets at every bound any histogram names, so series with different boundaries still add up.
export function mergedBuckets(snapshots: readonly HistogramSnapshot[]) {
	const bounds = pipe(
		Array.flatMap(snapshots, snapshot => snapshot.bounds),
		Array.dedupe,
		Array.sort(Number.Order)
	)
	const own = Array.map(snapshots, cumulativeOf)
	return {
		bounds,
		count: Number.sumAll(Array.map(snapshots, snapshot => snapshot.count)),
		cumulative: Array.map(bounds, bound => Number.sumAll(Array.map(own, histogram => cumulativeAt(histogram, bound))))
	}
}

// The nearest-rank percentile of merged buckets: the first bound at or above the rank, else the greatest observation.
export function bucketPercentile(merged: ReturnType<typeof mergedBuckets>, quantile: number, max: number) {
	if (merged.count <= 0) return 0
	const rank = Number.max(0, Math.ceil(quantile * merged.count) - 1)
	return pipe(
		merged.cumulative,
		Array.findFirstIndex(count => count > rank),
		Option.match({onNone: Function.constant(max), onSome: at => merged.bounds[at] ?? max})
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

// The observations over the range as one histogram: their counts add, and the percentiles rest on merged buckets.
export function histogramState(snapshots: readonly HistogramSnapshot[], cutoff: number): HistogramState {
	const over = Array.filter(snapshots, snapshot => snapshot.time > cutoff)
	const merged = mergedBuckets(over)
	const max = pipe(
		over,
		Array.map(snapshot => snapshot.max),
		Array.match({onEmpty: Function.constant(0), onNonEmpty: Number.maxAll})
	)
	const min = pipe(
		over,
		Array.map(snapshot => snapshot.min),
		Array.match({onEmpty: Function.constant(0), onNonEmpty: Number.minAll})
	)
	return {
		count: merged.count,
		max,
		min,
		p50: bucketPercentile(merged, 0.5, max),
		p95: bucketPercentile(merged, 0.95, max),
		sum: Number.sumAll(Array.map(over, snapshot => snapshot.sum))
	}
}
