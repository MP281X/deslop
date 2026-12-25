import {Array, DateTime, Duration, Function, Number, Option, Record, Struct, pipe} from 'effect'

import {AppSample, Sample} from './contract.ts'
import type {MachineSample, Point} from './contract.ts'
import {appMeans, mean} from './shared.ts'

// The series stored: the longest range each is read for, and its spacing, so a range's 60 slots hold a few points each.
export const SERIES = [
	{range: Duration.minutes(10), step: Duration.seconds(10)},
	{range: Duration.hours(1), step: Duration.minutes(1)},
	{range: Duration.days(1), step: Duration.minutes(15)},
	{range: Duration.days(10), step: Duration.hours(1)},
	{range: Duration.days(30), step: Duration.hours(6)}
] as const

// The spacing of the series a range reads.
export function stepOf(range: Duration.Duration) {
	return pipe(
		SERIES,
		Array.findFirst(series => Duration.isGreaterThanOrEqualTo(series.range, range)),
		Option.getOrElse(() => SERIES[4]),
		Struct.get('step')
	)
}

// Where a series begins: its range ago, and one bucket.
export function beginningOf(
	series: {readonly range: Duration.Duration; readonly step: Duration.Duration},
	now: DateTime.Utc
) {
	return DateTime.subtractDuration(now, Duration.sum(series.range, series.step))
}

// A point every range of its series has stopped showing, as the prune deletes it.
export function expired(row: Sample, now: DateTime.Utc) {
	return Array.some(
		SERIES,
		series => Duration.equals(series.step, row.step) && DateTime.isLessThan(row.since, beginningOf(series, now))
	)
}

// The middle of what a point covers, which is when its average stood.
export function midOf(sample: Sample) {
	return DateTime.makeUnsafe(
		Math.floor((DateTime.toEpochMillis(sample.since) + DateTime.toEpochMillis(sample.time)) / 2)
	)
}

// Slot IDs are calendar boundaries, not offsets in a moving window.
export function slotAt(slot: Duration.Duration, time: DateTime.Utc) {
	return Math.ceil(DateTime.toEpochMillis(time) / Duration.toMillis(slot))
}

// A bucket's samples as one point: its use averaged over the bucket, so a short spike still counts; sizes and totals from the latest.
function merge(bucket: Array.NonEmptyReadonlyArray<Sample>) {
	if (bucket.length === 1) return bucket[0]
	const last = Array.lastNonEmpty(bucket)
	return Sample.make({
		...Struct.pick(last, ['memoryTotal', 'step', 'time']),
		apps: pipe(
			appMeans(bucket),
			Array.map(app =>
				AppSample.make({
					cpu: app[1].cpu,
					id: app[0],
					memory: pipe(app[1].memory, Option.getOrElse(Function.constant(0)), Number.round(0))
				})
			),
			Option.liftPredicate(() => Array.some(bucket, point => Option.isSome(point.apps)))
		),
		cpu: mean(bucket, Struct.get('cpu')),
		measured: Array.reduce(bucket, Duration.zero, (sum, point) => Duration.sum(sum, point.measured)),
		memoryUsed: Option.getOrElse(
			mean(bucket, point => Option.some(point.memoryUsed)),
			() => last.memoryUsed
		),
		since: bucket[0].since,
		storageUsed: mean(bucket, Struct.get('storageUsed'))
	})
}

// What a measurement changes in each series: the stored point of the bucket it falls in, merged with it, or a new point.
export function rollup(point: Point, stored: readonly Sample[]) {
	return Array.map(SERIES, series => {
		const fresh = Sample.make(Struct.assign(point, {since: point.time, step: series.step}))
		return pipe(
			stored,
			Array.findFirst(row => Duration.equals(row.step, series.step)),
			Option.match({onNone: () => fresh, onSome: row => merge([row, fresh])})
		)
	})
}

// A series as it stands, oldest first: its stored points and those still held, each in place of the one stored for its bucket. A save that fails keeps ever more of them here alone.
export function withHeld<Row extends MachineSample>(
	stored: readonly Row[],
	held: readonly Sample[],
	step: Duration.Duration
) {
	return pipe(
		[...stored, ...Array.filter(held, row => Duration.equals(row.step, step))],
		Record.fromIterableBy(row => `${DateTime.toEpochMillis(row.since)}`),
		Record.values,
		Array.sortWith(Struct.get('since'), DateTime.Order)
	)
}

// The samples of a range, oldest first, in its 60 slots; an empty slot is a gap, not a zero. One that is not over yet is left out where the wall clock moved backwards.
export function slotsOf(samples: readonly Sample[], range: Duration.Duration, now: DateTime.Utc) {
	const slot = Duration.divideUnsafe(range, 60)
	const first = slotAt(slot, now) - 59
	const slots = pipe(
		samples,
		Array.filter(
			row =>
				DateTime.isGreaterThan(row.time, DateTime.subtractDuration(now, range)) &&
				DateTime.isLessThanOrEqualTo(row.time, now)
		),
		// The fraction of a slot at the left of the rolling window belongs in its first slot.
		Array.groupBy(row => `${Number.max(first, slotAt(slot, row.time))}`)
	)
	return Array.makeBy(60, index => pipe(slots, Record.get(`${first + index}`), Option.map(merge)))
}
