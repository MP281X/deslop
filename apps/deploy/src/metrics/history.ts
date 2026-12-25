import {Array, DateTime, Duration, Function, Number, Option, Record, Struct, pipe} from 'effect'

import {AppSample, HistoryMinutes, Sample} from './contract.ts'
import type {MachineSample, Point} from './contract.ts'
import {appMeans, chartWindow, mean} from './shared.ts'

// Each range's series spacing, so its 60 slots hold a few points each. Ten days read the week's hourly series, which keeps its points for them.
export const SERIES = {
	10: Duration.seconds(10),
	60: Duration.minutes(1),
	1440: Duration.minutes(15),
	10_080: Duration.hours(1),
	14_400: Duration.hours(1),
	43_200: Duration.hours(6)
} satisfies Record<HistoryMinutes, Duration.Duration>

// Every series stored, once each.
export const STEPS = pipe(
	HistoryMinutes.literals,
	Array.map(minutes => SERIES[minutes]),
	Array.dedupeWith(Duration.equals)
)

// How long a series keeps a point: the longest range that reads it, and one bucket.
export function retention(step: Duration.Duration) {
	return pipe(
		HistoryMinutes.literals,
		Array.filter(minutes => Duration.equals(SERIES[minutes], step)),
		Array.reduce(Duration.zero, (longest, minutes) => Duration.max(longest, Duration.minutes(minutes))),
		Duration.sum(step)
	)
}

// A point every range of its series has stopped showing, as the prune deletes it.
export function expired(row: Sample, now: DateTime.Utc) {
	return Array.some(
		STEPS,
		step =>
			Duration.equals(step, row.step) &&
			DateTime.toEpochMillis(row.since) < DateTime.toEpochMillis(now) - Duration.toMillis(retention(step))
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
	return Array.map(STEPS, step => {
		const fresh = Sample.make(Struct.assign(point, {since: point.time, step}))
		return pipe(
			stored,
			Array.findFirst(row => Duration.equals(row.step, step)),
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
				DateTime.isGreaterThan(row.time, chartWindow(range, now).start) && DateTime.isLessThanOrEqualTo(row.time, now)
		),
		// The fraction of a slot at the left of the rolling window belongs in its first slot.
		Array.groupBy(row => `${Number.max(first, slotAt(slot, row.time))}`)
	)
	return Array.makeBy(60, index => pipe(slots, Record.get(`${first + index}`), Option.map(merge)))
}
