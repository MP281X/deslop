import type {Duration} from 'effect'
import {
	Predicate,
	Array,
	Boolean,
	DateTime,
	Effect,
	Equal,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Record,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AppHistoryFrame, AppHour, MachineHistory, ProcessDays, ProcessHistory, ProcessUsage} from './contract.ts'
import type {BandId, MachineHistoryFrame, ProcessDaysFrame, ProcessTracks} from './contract.ts'

import {EXECUTABLE_TRACK_PREFIX, INSTANCE_TRACK_PREFIX, ProcessLabel, ProcessTrack} from '#inventory/contract.ts'
import type {AppId, Process} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

export type HistoryRows<A> = HashMap.HashMap<number, A>

export type HistorySnapshot<A, S> = {readonly rows: HistoryRows<A>; readonly status: S}
export type HistoryFrame<A, S> = {
	readonly remove: readonly number[]
	readonly revision: number
	readonly status: S
	readonly upsert: readonly (readonly [number, A])[]
}

const byKey = Order.mapInput(Order.Number, (entry: readonly [number, unknown]) => entry[0])

function ordered<A>(rows: HistoryRows<A>) {
	return Array.sort(HashMap.toEntries(rows), byKey)
}

// Only complete snapshots may slide in a shared stream. Each subscriber gets its own reset and consecutive revisions.
export function historyFrames<A, S, E, R>(
	source: Stream.Stream<HistorySnapshot<A, S>, E, R>,
	sameStatus: (before: S, after: S) => boolean
) {
	type State = HistorySnapshot<A, S> & {readonly revision: number}
	return Stream.mapAccum(source, Option.none<State>, (previous, snapshot) => {
		const last = Option.getOrUndefined(previous)
		if (last?.rows === snapshot.rows && sameStatus(last.status, snapshot.status)) return Tuple.make(previous, [])
		const saved = last?.rows ?? HashMap.empty<number, A>()
		const upsert = pipe(
			snapshot.rows,
			HashMap.toEntries,
			Array.filter(entry =>
				pipe(
					HashMap.get(saved, entry[0]),
					Option.exists(value => value === entry[1]),
					Boolean.not
				)
			)
		)
		const remove = pipe(
			saved,
			HashMap.keys,
			Array.fromIterable,
			Array.filter(key => !HashMap.has(snapshot.rows, key))
		)

		if (
			Predicate.isNotUndefined(last) &&
			Array.isArrayEmpty(upsert) &&
			Array.isArrayEmpty(remove) &&
			sameStatus(last.status, snapshot.status)
		) {
			return Tuple.make(previous, [])
		}
		const revision = Number.increment(last?.revision ?? -1)
		const frame = {remove, revision, status: snapshot.status, upsert: Array.sort(upsert, byKey)} satisfies HistoryFrame<
			A,
			S
		>
		return Tuple.make(Option.some({...snapshot, revision}), [frame])
	})
}

function applyFrames<A, S, P, B, E, R>(
	source: Stream.Stream<HistoryFrame<A, S>, E, R>,
	empty: () => P,
	update: (projection: P, frame: HistoryFrame<A, S>, previous: HistoryRows<A>) => P,
	value: (projection: P, snapshot: HistorySnapshot<A, S>) => B
) {
	type State = {readonly projection: P; readonly revision: number; readonly rows: HistoryRows<A>}
	return Stream.mapAccumEffect(source, Option.none<State>, (previous, frame) => {
		const last = Option.getOrUndefined(previous)
		const reset = frame.revision === 0
		if (!reset && (Predicate.isUndefined(last) || frame.revision !== Number.increment(last.revision))) {
			return Effect.fail(DeployError.make({message: 'History updates were interrupted.'}))
		}
		const base = reset ? HashMap.empty<number, A>() : (last?.rows ?? HashMap.empty<number, A>())
		const rows = pipe(base, HashMap.removeMany(frame.remove), HashMap.setMany(frame.upsert))
		const projection = update(reset ? empty() : (last?.projection ?? empty()), frame, base)
		return Effect.succeed([
			Option.some({projection, revision: frame.revision, rows}),
			[value(projection, {rows, status: frame.status})]
		] as const)
	})
}

export function machineHistoryFrames<E, R>(source: Stream.Stream<MachineHistoryFrame, E, R>) {
	return applyFrames(source, Function.constUndefined, Function.constUndefined, (_projection, snapshot) =>
		MachineHistory.make({...snapshot.status, samples: Array.map(ordered(snapshot.rows), entry => entry[1])})
	)
}

export function processDaysFrames<E, R>(source: Stream.Stream<ProcessDaysFrame, E, R>) {
	return applyFrames(source, Function.constUndefined, Function.constUndefined, (_projection, snapshot) =>
		ProcessDays.make({slots: HashMap.toEntries(snapshot.rows)})
	)
}

export type ProcessFrame = HistoryFrame<ProcessTracks, AppHistoryFrame['status']>
// Each track is indexed by time; replacing or aging out a row updates only its own tracks.
type Tracks = HashMap.HashMap<string, HistoryRows<ProcessTrack>>

function updateTracks(tracks: Tracks, frame: ProcessFrame, previous: HistoryRows<ProcessTracks>) {
	const trimmed = Array.reduce([...frame.remove, ...Array.map(frame.upsert, row => row[0])], tracks, (current, key) =>
		pipe(
			HashMap.get(previous, key),
			Option.getOrElse(Array.empty<ProcessTrack>),
			Array.reduce(current, (all, row) =>
				HashMap.modifyAt(all, row.key, known =>
					pipe(known, Option.map(HashMap.remove(key)), Option.filter(Predicate.not(HashMap.isEmpty)))
				)
			)
		)
	)
	return Array.reduce(frame.upsert, trimmed, (current, entry) =>
		Array.reduce(entry[1], current, (all, row) =>
			HashMap.modifyAt(all, row.key, known =>
				pipe(known, Option.getOrElse(HashMap.empty<number, ProcessTrack>), HashMap.set(entry[0], row), Option.some)
			)
		)
	)
}

const trackViews = new WeakMap<HistoryRows<ProcessTrack>, Option.Option<ProcessHistory>>()

function processViews(tracks: Tracks, time: DateTime.Utc) {
	return pipe(
		HashMap.values(tracks),
		Array.fromIterable,
		Array.map((rows: HistoryRows<ProcessTrack>) => {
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
						samples: Array.map(sorted, row =>
							ProcessUsage.make({...Struct.pick(row[1], ['cpu', 'memory']), time: DateTime.makeUnsafe(row[0])})
						)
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
		upsert: processViews(updateTracks(HashMap.empty(), frame, HashMap.empty()), frame.status.time)
	})
}

export function appHistoryFrames<E, R>(source: Stream.Stream<AppHistoryFrame, E, R>) {
	return applyFrames(
		Stream.map(
			source,
			frame =>
				({
					...Struct.pick(frame, ['remove', 'revision', 'status']),
					upsert: pipe(
						frame.upsert,
						Array.reduce(HashMap.empty<number, ProcessTracks>(), (rows, track) =>
							Array.reduce(track.samples, rows, (all, sample) => {
								const at = DateTime.toEpochMillis(sample.time)
								return HashMap.set(
									all,
									at,
									pipe(
										HashMap.get(all, at),
										Option.getOrElse(Array.empty<ProcessTrack>),
										Array.append(
											ProcessTrack.make({
												...Struct.pick(track, ['key', 'label', 'parentKey']),
												...Struct.pick(sample, ['cpu', 'memory'])
											})
										)
									)
								)
							})
						),
						HashMap.toEntries
					)
				}) satisfies ProcessFrame
		),
		HashMap.empty<string, HistoryRows<ProcessTrack>>,
		updateTracks,
		(tracks, snapshot) => AppHour.make({...snapshot.status, processes: processViews(tracks, snapshot.status.time)})
	)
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

// All service readings count toward memory. A missing executable used nothing.
// A present executable without a CPU delta is excluded from that mean alone.
export function processAverage(totals: {
	readonly cpu: number
	readonly memory: number
	readonly readings: number
	readonly unread: number
}) {
	return {
		cpu: pipe(
			totals.readings - totals.unread,
			Option.liftPredicate(weight => weight > 0),
			Option.map(weight => totals.cpu / weight)
		),
		memory: totals.memory / totals.readings
	}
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
