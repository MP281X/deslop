import {Array, DateTime, Duration, Function, Number, Option, Predicate, Record, Struct, pipe} from 'effect'

import {AppSample, HistoryMinutes, Sample} from './contract.ts'
import type {Point} from './contract.ts'
import {chartWindow} from './shared.ts'

import type {AppId} from '#inventory/contract.ts'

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
function slotAt(slot: Duration.Duration, time: DateTime.Utc) {
	return Math.ceil(DateTime.toEpochMillis(time) / Duration.toMillis(slot))
}

// Average known readings by how long each was measured, so unread time between them weighs nothing.
function mean(
	bucket: readonly Sample[],
	coverage: (point: Sample, index: number) => Duration.Duration,
	read: (point: Sample, index: number) => Option.Option<number>
) {
	const result = Array.reduce(bucket, {total: 0, weight: 0}, (sum, point, index) => {
		const value = Option.getOrUndefined(read(point, index))
		if (Predicate.isUndefined(value)) return sum
		const measured = Duration.toMillis(coverage(point, index))
		return {total: sum.total + value * measured, weight: sum.weight + measured}
	})
	return result.weight === 0 ? Option.none<number>() : Option.some(result.total / result.weight)
}

function coverageSum(bucket: readonly Sample[], coverage: (point: Sample, index: number) => Duration.Duration) {
	return Array.reduce(bucket, Duration.zero, (sum, point, index) => Duration.sum(sum, coverage(point, index)))
}

// A bucket's samples as one point: its use averaged over the bucket, so a short spike still counts; sizes and totals from the latest, as is each workload's disk space, which a reading every few minutes measures whole.
function merge(bucket: Array.NonEmptyReadonlyArray<Sample>) {
	if (bucket.length === 1) return bucket[0]
	const reported = Array.filter(bucket, point => Option.isSome(point.apps))
	const appsById = Array.map(reported, point =>
		pipe(point.apps, Option.getOrElse(Array.empty<AppSample>), Record.fromIterableBy(Struct.get('id')))
	)
	// An app missing from a point that measured apps used nothing then, for as long as the point measured; one just started has no CPU reading yet, so its CPU average counts only the time it was read.
	function appMean(
		id: AppId,
		coverage: (point: Sample, index: number) => Duration.Duration,
		read: (app: AppSample) => Option.Option<number>
	) {
		return mean(reported, coverage, (_point, index) =>
			Option.match(Option.fromUndefinedOr(appsById[index]?.[id]), {onNone: () => Option.some(0), onSome: read})
		)
	}
	const last = Array.lastNonEmpty(bucket)
	return Sample.make({
		...Struct.pick(last, ['memoryTotal', 'step', 'time']),
		appStorage: pipe(
			bucket,
			Array.findLast(point => Option.isSome(point.appStorage)),
			Option.flatMap(Struct.get('appStorage'))
		),
		apps: Array.match(reported, {
			onEmpty: () => Option.none(),
			onNonEmpty: () =>
				Option.some(
					Array.map(
						Array.dedupe(
							Array.flatMap(reported, point =>
								pipe(point.apps, Option.getOrElse(Array.empty), Array.map(Struct.get('id')))
							)
						),
						id => {
							const durations = Option.all(
								Array.map(reported, (point, index) =>
									Option.match(Option.fromUndefinedOr(appsById[index]?.[id]), {
										onNone: () => Option.some(point.appsCoverage),
										onSome: found => found.cpuCoverage
									})
								)
							)
							return AppSample.make({
								cpu: Option.flatMap(durations, weights =>
									appMean(
										id,
										(_point, index) => weights[index] ?? Duration.zero,
										app => app.cpu
									)
								),
								cpuCoverage: Option.map(durations, weights => Array.reduce(weights, Duration.zero, Duration.sum)),
								id,
								memory: pipe(
									appMean(
										id,
										point => point.appsCoverage,
										app => Option.some(app.memory)
									),
									Option.getOrElse(Function.constant(0)),
									Number.round(0)
								)
							})
						}
					)
				)
		}),
		appsCoverage: coverageSum(bucket, point => point.appsCoverage),
		cpu: mean(
			bucket,
			point => point.cpuCoverage,
			point => point.cpu
		),
		cpuCoverage: coverageSum(bucket, point => point.cpuCoverage),
		memoryCoverage: coverageSum(bucket, point => point.memoryCoverage),
		memoryUsed: Option.getOrElse(
			mean(
				bucket,
				point => point.memoryCoverage,
				point => Option.some(point.memoryUsed)
			),
			() => last.memoryUsed
		),
		since: bucket[0].since,
		storageCoverage: coverageSum(bucket, point => point.storageCoverage),
		storageUsed: mean(
			bucket,
			point => point.storageCoverage,
			point => point.storageUsed
		)
	})
}

// What a measurement changes in each series: the stored point of the bucket it falls in, merged with it, or a new point.
export function rollup(point: Point, stored: readonly Sample[]) {
	return Array.map(STEPS, step => {
		// A reading covers the whole second its CPU was read, or none when it wasn't.
		const fresh = Sample.make(
			Struct.assign(point, {
				apps: Option.map(
					point.apps,
					Array.map(app => AppSample.measured(app, point.appsCoverage))
				),
				since: point.time,
				step
			})
		)
		return pipe(
			stored,
			Array.findFirst(row => Duration.equals(row.step, step)),
			Option.match({onNone: () => fresh, onSome: row => merge([row, fresh])})
		)
	})
}

// The samples of a range in its 60 slots, oldest first; an empty slot is a gap, not a zero. One that is not over yet is left out where the wall clock moved backwards.
export function slotsOf(samples: readonly Sample[], range: Duration.Duration, now: DateTime.Utc) {
	const slot = Duration.divideUnsafe(range, 60)
	const first = slotAt(slot, now) - 59
	const slots = pipe(
		samples,
		Array.filter(
			row =>
				DateTime.isGreaterThan(row.time, chartWindow(range, now).start) && DateTime.isLessThanOrEqualTo(row.time, now)
		),
		// A sample both saved and still held is the one held.
		Record.fromIterableBy(row => `${DateTime.toEpochMillis(row.since)}`),
		Record.values,
		Array.sortWith(Struct.get('since'), DateTime.Order),
		// The fraction of a slot at the left of the rolling window belongs in its first slot.
		Array.groupBy(row => `${Number.max(first, slotAt(slot, row.time))}`)
	)
	return Array.makeBy(60, index => pipe(slots, Record.get(`${first + index}`), Option.map(merge)))
}
