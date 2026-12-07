import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Struct,
	pipe
} from 'effect'

import {HistoryMinutes, Sample} from './contract.ts'
import type {AppSample, Point} from './contract.ts'
import {chartWindow} from './shared.ts'

import type {AppId} from '#inventory/contract.ts'

// Each range's series spacing, so its 60 slots hold a few points each. A series keeps its range.
export const SERIES = {
	10: Duration.seconds(10),
	60: Duration.minutes(1),
	1440: Duration.minutes(15),
	10_080: Duration.hours(1),
	43_200: Duration.hours(6)
} satisfies Record<HistoryMinutes, Duration.Duration>

// A point its series' range no longer shows: older than the range and one bucket, as the prune deletes it.
export function expired(row: Sample, now: DateTime.Utc) {
	return Array.some(
		HistoryMinutes.literals,
		minutes =>
			Duration.equals(SERIES[minutes], row.step) &&
			DateTime.toEpochMillis(row.since) <
				DateTime.toEpochMillis(now) - Duration.toMillis(Duration.minutes(minutes)) - Duration.toMillis(SERIES[minutes])
	)
}

// A range's slot width: every range draws 60 slots.
export function resolution(range: Duration.Duration) {
	return Duration.divideUnsafe(range, 60)
}

// Slot IDs are calendar boundaries, not offsets in a moving window.
function slotAt(slot: Duration.Duration, time: DateTime.Utc) {
	return Math.ceil(DateTime.toEpochMillis(time) / Duration.toMillis(slot))
}

function firstSlot(slot: Duration.Duration, time: DateTime.Utc) {
	return slotAt(slot, time) - 59
}

// Average known readings by how long each was measured, so unread time between them weighs nothing.
function mean(
	bucket: readonly Sample[],
	coverage: (point: Sample, index: number) => Duration.Duration,
	read: (point: Sample, index: number) => Option.Option<number>
) {
	const known = Array.getSomes(
		Array.map(bucket, (point, index) =>
			Option.map(read(point, index), value => ({value, weight: Duration.toMillis(coverage(point, index))}))
		)
	)
	if (Number.sumAll(Array.map(known, entry => entry.weight)) === 0) return Option.none<number>()
	return Option.some(
		Number.sumAll(Array.map(known, entry => entry.value * entry.weight)) /
			Number.sumAll(Array.map(known, entry => entry.weight))
	)
}

function coverageSum(bucket: readonly Sample[], coverage: (point: Sample, index: number) => Duration.Duration) {
	return Array.reduce(bucket, Duration.zero, (sum, point, index) => Duration.sum(sum, coverage(point, index)))
}

// A bucket's samples as one point: its use averaged over the bucket, so a short spike still counts; sizes and totals from the latest.
function merge(bucket: Array.NonEmptyReadonlyArray<Sample>) {
	if (bucket.length === 1) return bucket[0]
	const reported = Array.filter(bucket, point => Option.isSome(point.apps))
	const appsById = Array.map(reported, point =>
		pipe(
			point.apps,
			Option.getOrElse(Array.empty<AppSample>),
			Record.fromIterableBy(app => app.id)
		)
	)
	function appPoint(id: AppId, index: number) {
		return Option.fromUndefinedOr(appsById[index]?.[id])
	}
	// An app missing from a point that measured apps used nothing then, for as long as the point measured; one just started has no CPU reading yet, so its CPU average counts only the time it was read.
	function appMean(
		id: AppId,
		coverage: (point: Sample, index: number) => Duration.Duration,
		read: (app: AppSample) => Option.Option<number>
	) {
		return mean(reported, coverage, (_point, index) =>
			Option.match(appPoint(id, index), {onNone: () => Option.some(0), onSome: read})
		)
	}
	const last = Array.lastNonEmpty(bucket)
	return Sample.make({
		...Struct.pick(last, ['memoryTotal', 'step', 'time']),
		apps: Array.match(reported, {
			onEmpty: () => Option.none(),
			onNonEmpty: () =>
				Option.some(
					Array.map(
						Array.dedupe(
							Array.flatMap(reported, point =>
								pipe(
									point.apps,
									Option.getOrElse(Array.empty),
									Array.map(app => app.id)
								)
							)
						),
						id => {
							const durations = Option.all(
								Array.map(reported, (point, index) =>
									Option.match(appPoint(id, index), {
										onNone: () => Option.some(point.appsCoverage),
										onSome: found => found.cpuCoverage
									})
								)
							)
							return {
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
							}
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
	return Array.map([SERIES[10], SERIES[60], SERIES[1440], SERIES[10_080], SERIES[43_200]] as const, step => {
		// A reading covers the whole second its CPU was read, or none when it wasn't.
		const fresh = Sample.make({
			...point,
			apps: Option.map(
				point.apps,
				Array.map(app => ({
					...app,
					cpuCoverage: Option.some(
						Option.match(app.cpu, {onNone: () => Duration.zero, onSome: () => point.appsCoverage})
					)
				}))
			),
			since: point.time,
			step
		})
		return pipe(
			stored,
			Array.findFirst(row => Duration.equals(row.step, step)),
			Option.match({onNone: () => fresh, onSome: row => merge([row, fresh])})
		)
	})
}

export const EMPTY_HISTORY = {
	raw: HashMap.empty<number, {readonly key: number; readonly row: Sample}>(),
	slots: HashMap.empty<number, Sample>(),
	time: Option.none<DateTime.Utc>()
}

// Keep committed buckets when the pending buffer flushes; reproject only slots whose inputs changed.
export function updateHistory(
	previous: typeof EMPTY_HISTORY,
	changed: readonly Sample[],
	range: Duration.Duration,
	now: DateTime.Utc
) {
	const window = chartWindow(range, now)
	const slot = resolution(range)
	const start = {dirty: HashSet.empty<number>(), raw: previous.raw}
	function index(next: typeof start, row: Sample, id: number) {
		const old = Option.getOrUndefined(HashMap.get(next.raw, id))
		if (DateTime.isLessThanOrEqualTo(row.time, window.start)) {
			if (old === undefined) return next
			return {dirty: HashSet.add(next.dirty, old.key), raw: HashMap.remove(next.raw, id)}
		}
		// The fraction of a slot at the left of the rolling window belongs in its first slot.
		const key = Number.max(firstSlot(slot, now), slotAt(slot, row.time))
		const visible = DateTime.isLessThanOrEqualTo(row.time, now)
		if (
			old?.row === row &&
			old.key === key &&
			Option.exists(previous.time, at => DateTime.isLessThanOrEqualTo(row.time, at) === visible)
		) {
			return next
		}
		return {
			dirty: pipe(next.dirty, HashSet.add(key), HashSet.add(old?.key ?? key)),
			raw: HashMap.set(next.raw, id, {key, row})
		}
	}
	const projected = Array.reduce(
		changed,
		HashMap.reduce(previous.raw, start, (next, bucket, id) => index(next, bucket.row, id)),
		(next, row) => index(next, row, DateTime.toEpochMillis(row.since))
	)

	// Future rows are kept until visible if the wall clock moved backwards.
	const affected = pipe(
		HashMap.values(projected.raw),
		Array.fromIterable,
		Array.filter(bucket => HashSet.has(projected.dirty, bucket.key)),
		Array.filter(bucket => DateTime.isLessThanOrEqualTo(bucket.row.time, now)),
		Array.sort(Order.mapInput(DateTime.Order, (bucket: {readonly row: Sample}) => bucket.row.since)),
		Array.groupBy(bucket => `${bucket.key}`),
		Record.values
	)
	return {
		raw: projected.raw,
		slots: pipe(
			previous.slots,
			HashMap.removeMany(projected.dirty),
			HashMap.setMany(
				Array.map(affected, bucket => [bucket[0].key, merge(Array.map(bucket, point => point.row))] as const)
			)
		),
		time: Option.some(now)
	}
}

export function historySamples(slots: HashMap.HashMap<number, Sample>) {
	return pipe(
		HashMap.toEntries(slots),
		Array.sort(Order.mapInput(Order.Number, (entry: readonly [number, Sample]) => entry[0])),
		Array.map(entry => entry[1])
	)
}

// Tool and chart use the same projected buckets; absent slots are gaps, not zeros.
export function alignedSamples(samples: HashMap.HashMap<number, Sample>, range: Duration.Duration, now: DateTime.Utc) {
	const first = firstSlot(resolution(range), now)
	return Array.makeBy(60, index => HashMap.get(samples, first + index))
}
