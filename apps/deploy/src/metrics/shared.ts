import {
	Predicate,
	Array,
	DateTime,
	Duration,
	Effect,
	Equal,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Result,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {
	AppHistoryFrame,
	AppHour,
	AppUse,
	HistoryPoint,
	MachineHistory,
	MachineHistoryFrame,
	ProcessHistory,
	ProcessPeak,
	ProcessUsage
} from './contract.ts'
import type {AppSample, AppStorage, BandId, Sample} from './contract.ts'

import {EXECUTABLE_TRACK_PREFIX, INSTANCE_TRACK_PREFIX, ProcessLabel, ProcessTrack} from '#inventory/contract.ts'
import type {AppId, Process} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

export type HistoryRows<K, A> = HashMap.HashMap<K, A>

export type HistorySnapshot<K, A, S> = {readonly rows: HistoryRows<K, A>; readonly status: S}
export type HistoryFrame<K, A, S> = {
	readonly remove: readonly K[]
	readonly revision: number
	readonly status: S
	readonly upsert: readonly (readonly [K, A])[]
}

// Only complete snapshots may slide in a shared stream. Each subscriber gets its own reset and consecutive revisions. `narrow` leaves of a row that changed only what its subscriber doesn't hold.
export function historyFrames<K, A, S, E, R>(
	source: Stream.Stream<HistorySnapshot<K, A, S>, E, R>,
	options: {readonly narrow?: (row: A, sent: A) => A; readonly sameStatus: (before: S, after: S) => boolean}
) {
	type State = HistorySnapshot<K, A, S> & {readonly revision: number}
	return Stream.mapAccum(source, Option.none<State>, (previous, snapshot) => {
		const last = Option.getOrUndefined(previous)
		const same = Predicate.isNotUndefined(last) && options.sameStatus(last.status, snapshot.status)
		if (same && last.rows === snapshot.rows) return Tuple.make(previous, [])
		const saved = last?.rows ?? HashMap.empty<K, A>()
		const upsert = Array.flatMap(HashMap.toEntries(snapshot.rows), entry => {
			const [key, row] = entry
			return pipe(
				saved,
				HashMap.get(key),
				Option.match({
					onNone: () => [Tuple.make(key, row)],
					onSome: sent => (sent === row ? [] : [Tuple.make(key, options.narrow?.(row, sent) ?? row)])
				})
			)
		})
		const remove = pipe(
			saved,
			HashMap.keys,
			Array.fromIterable,
			Array.filter(key => !HashMap.has(snapshot.rows, key))
		)

		if (same && Array.isArrayEmpty(upsert) && Array.isArrayEmpty(remove)) return Tuple.make(previous, [])
		const revision = Number.increment(last?.revision ?? -1)
		return Tuple.make(Option.some({...snapshot, revision}), [
			{remove, revision, status: snapshot.status, upsert} satisfies HistoryFrame<K, A, S>
		])
	})
}

// Folds frames into what their subscriber holds. Revision zero starts over; a missed one fails, so the reader subscribes again.
export function applyFrames<F extends {readonly revision: number}, P, B, E, R>(
	source: Stream.Stream<F, E, R>,
	fold: {readonly empty: () => P; readonly update: (held: P, frame: F) => P; readonly value: (held: P, frame: F) => B}
) {
	type State = {readonly held: P; readonly revision: number}
	return Stream.mapAccumEffect(source, Option.none<State>, (previous, frame) => {
		const last = Option.getOrUndefined(previous)
		const reset = frame.revision === 0
		if (!reset && (Predicate.isUndefined(last) || frame.revision !== Number.increment(last.revision))) {
			return Effect.fail(DeployError.make({message: 'History updates were interrupted.'}))
		}
		const held = fold.update(reset ? fold.empty() : (last?.held ?? fold.empty()), frame)
		return Effect.succeed([Option.some({held, revision: frame.revision}), [fold.value(held, frame)]] as const)
	})
}

const byKey = Order.mapInput(Order.Number, (entry: readonly [number, unknown]) => entry[0])

function ordered<A>(rows: HistoryRows<number, A>) {
	return Array.sort(HashMap.toEntries(rows), byKey)
}

// A stored sample as a chart draws it: a value measured for no time wasn't read.
export function pointOf(sample: Sample) {
	return HistoryPoint.make({
		apps: pipe(
			sample.apps,
			Option.filter(() => Duration.isPositive(sample.appsCoverage)),
			Option.getOrElse(Array.empty<AppSample>),
			Record.fromIterableWith(app =>
				Tuple.make(
					app.id,
					AppUse.make({
						cpu: Option.filter(app.cpu, () => !Option.exists(app.cpuCoverage, Duration.isZero)),
						memory: app.memory
					})
				)
			)
		),
		cpu: Option.filter(sample.cpu, () => Duration.isPositive(sample.cpuCoverage)),
		memory: Option.liftPredicate(
			sample.memoryUsed,
			() => Duration.isPositive(sample.memoryCoverage) && sample.memoryTotal > 0
		),
		memoryTotal: sample.memoryTotal,
		storage: Option.filter(sample.storageUsed, () => Duration.isPositive(sample.storageCoverage)),
		storageApps: pipe(
			sample.appStorage,
			Option.getOrElse(Array.empty<AppStorage>),
			Record.fromIterableWith(entry => Tuple.make(entry.id, entry.used))
		),
		time: sample.time
	})
}

// The points a list draws. A machine starts thousands of units that live for minutes, so of the apps only the `listed` ones are sent; a list that changes sends every point again.
export function listedPoints<S>(
	previous: {readonly listed: HashSet.HashSet<AppId>; readonly points: WeakMap<Sample, HistoryPoint>},
	snapshot: HistorySnapshot<number, Sample, S>,
	listed: HashSet.HashSet<AppId>
) {
	const state = Equal.equals(previous.listed, listed) ? previous : {listed, points: new WeakMap<Sample, HistoryPoint>()}
	return Tuple.make(state, {
		rows: HashMap.map(snapshot.rows, sample => {
			const known = state.points.get(sample)
			if (Predicate.isNotUndefined(known)) return known
			const point = pointOf(
				Struct.assign(sample, {
					apps: Option.map(
						sample.apps,
						Array.filter(app => HashSet.has(listed, app.id))
					)
				})
			)
			state.points.set(sample, point)
			return point
		}),
		status: snapshot.status
	})
}

export function packMachineHistory(frame: HistoryFrame<number, HistoryPoint, MachineHistoryFrame['status']>) {
	return MachineHistoryFrame.make({
		...frame,
		apps: pipe(
			Array.flatMap(frame.upsert, row => Record.keys(row[1].apps)),
			HashSet.fromIterable,
			Array.fromIterable,
			Array.map(id => {
				const uses = Array.map(frame.upsert, row => Record.get(row[1].apps, id))
				return {
					cpu: Array.map(uses, Option.flatMap(Struct.get('cpu'))),
					id,
					memory: Array.map(uses, Option.map(Struct.get('memory')))
				}
			})
		)
	})
}

export function machineHistoryFrames<E, R>(source: Stream.Stream<MachineHistoryFrame, E, R>) {
	return applyFrames(source, {
		empty: HashMap.empty<number, HistoryPoint>,
		update: (rows, frame) =>
			pipe(
				rows,
				HashMap.removeMany(frame.remove),
				HashMap.setMany(
					Array.map(frame.upsert, (row, index) =>
						Tuple.make(
							row[0],
							HistoryPoint.make({
								...row[1],
								apps: pipe(
									frame.apps,
									Array.map(app =>
										Option.map(Option.flatten(Array.get(app.memory, index)), memory =>
											Tuple.make(app.id, AppUse.make({cpu: Option.flatten(Array.get(app.cpu, index)), memory}))
										)
									),
									Array.getSomes,
									Record.fromEntries
								)
							})
						)
					)
				)
			),
		value: (rows, frame) => MachineHistory.make({...frame.status, points: Array.map(ordered(rows), entry => entry[1])})
	})
}

// The slot of the hour's chart a reading lies in: a slot is numbered by its start and holds its end.
export function minuteOf(time: DateTime.Utc) {
	return Number.decrement(Math.ceil(DateTime.toEpochMillis(time) / 60_000))
}

// The oldest minute with a reading of the hour before this moment, itself only partly inside it.
export function oldestMinute(time: DateTime.Utc) {
	return minuteOf(DateTime.subtractDuration(time, Duration.hours(1)))
}

export type ProcessFrame = HistoryFrame<number, readonly ProcessPeak[], AppHistoryFrame['status']>
// Each track is indexed by minute; a rise or an expiry updates only its own tracks.
type Tracks = HashMap.HashMap<string, HistoryRows<number, ProcessPeak>>

function addPeaks(tracks: Tracks, peaks: readonly ProcessPeak[]) {
	return Array.reduce(peaks, tracks, (all, peak) =>
		HashMap.modifyAt(all, peak.key, known =>
			pipe(
				known,
				Option.getOrElse(HashMap.empty<number, ProcessPeak>),
				HashMap.set(minuteOf(peak.time), peak),
				Option.some
			)
		)
	)
}

const trackViews = new WeakMap<HistoryRows<number, ProcessPeak>, Option.Option<ProcessHistory>>()

function processViews(tracks: Tracks, time: DateTime.Utc) {
	return pipe(
		HashMap.values(tracks),
		Array.fromIterable,
		Array.map((rows: HistoryRows<number, ProcessPeak>) => {
			const saved = trackViews.get(rows)
			if (Predicate.isNotUndefined(saved)) return saved
			const sorted = ordered(rows)
			const view = pipe(
				sorted,
				Array.last,
				Option.map(entry =>
					ProcessHistory.make({
						key: entry[1].key,
						label: ProcessLabel.make({detail: '', name: entry[1].label.name}),
						// Keep the first observed link even if Linux later reparents the child.
						parentKey: Array.findFirst(sorted, row => row[1].parentKey),
						samples: Array.map(sorted, row => ProcessUsage.make(Struct.pick(row[1], ['cpu', 'memory', 'time'])))
					})
				)
			)
			trackViews.set(rows, view)
			return view
		}),
		Array.getSomes,
		Array.sort(
			pipe(
				Order.Number,
				Order.mapInput((track: ProcessHistory) => DateTime.toEpochMillis(track.samples[0]?.time ?? time)),
				Order.combine(Order.mapInput(Order.String, track => track.key))
			)
		)
	)
}

export function packAppHistory(frame: ProcessFrame) {
	return AppHistoryFrame.make({
		...frame,
		upsert: processViews(
			addPeaks(
				HashMap.empty(),
				Array.flatMap(frame.upsert, row => row[1])
			),
			frame.status.time
		)
	})
}

export function appHistoryFrames<E, R>(source: Stream.Stream<AppHistoryFrame, E, R>) {
	return applyFrames(source, {
		empty: HashMap.empty<string, HistoryRows<number, ProcessPeak>>,
		update: (tracks, frame) =>
			addPeaks(
				Array.isReadonlyArrayEmpty(frame.remove)
					? tracks
					: HashMap.filterMap(tracks, rows =>
							pipe(
								rows,
								HashMap.removeMany(frame.remove),
								Result.liftPredicate(Predicate.not(HashMap.isEmpty), Function.constVoid)
							)
						),
				Array.flatMap(frame.upsert, track =>
					Array.map(track.samples, sample =>
						ProcessPeak.make(Struct.assign(sample, Struct.pick(track, ['key', 'label', 'parentKey'])))
					)
				)
			),
		value: (tracks, frame) => AppHour.make({...frame.status, processes: processViews(tracks, frame.status.time)})
	})
}

export function chartWindow(range: Duration.Duration, now: DateTime.Utc) {
	return {end: now, start: DateTime.subtractDuration(now, range)}
}

// A band's label: the page's name for the app when it has a row, else the unit or container the id names.
export function bandName(id: BandId, labels: Record<AppId, string>) {
	if (id === 'other') return 'Low impact'
	if (id === 'system') return 'System'
	return pipe(
		labels,
		Record.get(id),
		Option.getOrElse(() =>
			pipe(
				id,
				String.replace(/^container:/u, 'container '),
				String.replaceAll(/^service:[a-z]+:(?:deslop-)?|\.service$/gu, '')
			)
		)
	)
}

// Keep sub-tenth readings instead of rounding true activity to zero.
export function roundedPercent(value: number) {
	const rounded = Number.round(value, 1)
	if (rounded === 0) return value
	return rounded
}

export function sameHistoryInfo<S extends {readonly time: DateTime.Utc}>(before: S, after: S) {
	const earlier = Struct.omit(before, ['time'])
	return pipe(after, Struct.omit(['time']), Equal.equals(earlier))
}

export function processKey(label: ProcessLabel) {
	return `${EXECUTABLE_TRACK_PREFIX}${label.name.length}:${label.name}${label.detail.length}:${label.detail}`
}

// An instance keeps its key through exec and reparenting. A snapshot without identity
// can only describe the whole executable, like the older stored readings.
export function processTrackUsage(rows: readonly Process[]) {
	const instances = Record.fromIterableBy(rows, row => String.String(row.pid))
	return pipe(
		rows,
		Array.groupBy(row =>
			Option.match(row.instance, {onNone: () => processKey(row.label), onSome: key => `${INSTANCE_TRACK_PREFIX}${key}`})
		),
		Record.toEntries,
		Array.map(group => {
			const first = group[1][0]
			const measured = Array.flatMap(group[1], row => Option.toArray(row.cpu))
			return ProcessTrack.make({
				cpu: Option.liftPredicate(Number.sumAll(measured), () => measured.length === group[1].length),
				key: group[0],
				label: first.label,
				memory: Number.sumAll(Array.map(group[1], Struct.get('memory'))),
				parentKey: pipe(
					first.instance,
					Option.filter(() => first.pid !== first.parent),
					Option.flatMap(() => Record.get(instances, String.String(first.parent))),
					Option.flatMap(Struct.get('instance')),
					Option.map(key => `${INSTANCE_TRACK_PREFIX}${key}`)
				)
			})
		})
	)
}
