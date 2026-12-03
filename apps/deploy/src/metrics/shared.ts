import {
	Predicate,
	Array,
	Boolean,
	DateTime,
	Duration,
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
	pipe
} from 'effect'

import type {
	AppHistoryFrame,
	AppHour,
	BandId,
	MachineHistory,
	MachineHistoryFrame,
	ProcessTracks,
	Sample
} from './contract.ts'

import {EXECUTABLE_TRACK_PREFIX} from '#inventory/contract.ts'
import type {AppId, Process, ProcessLabel} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

export type HistoryRows<A> = HashMap.HashMap<number, A>

export type HistorySnapshot<A, S> = {readonly rows: HistoryRows<A>; readonly status: S}
type HistoryFrame<A, S> = {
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
			last !== undefined &&
			Array.isArrayEmpty(upsert) &&
			Array.isArrayEmpty(remove) &&
			sameStatus(last.status, snapshot.status)
		) {
			return [previous, []] as const
		}
		const revision = (last?.revision ?? -1) + 1
		const frame = {remove, revision, status: snapshot.status, upsert: Array.sort(upsert, byKey)} satisfies HistoryFrame<
			A,
			S
		>
		return [Option.some({...snapshot, revision}), [frame]] as const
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
		if (!reset && (last === undefined || frame.revision !== last.revision + 1)) {
			return Effect.fail(DeployError.make({message: 'History updates were interrupted.'}))
		}
		const base = Boolean.match(reset, {
			onFalse: () => last?.rows ?? HashMap.empty<number, A>(),
			onTrue: HashMap.empty<number, A>
		})
		const rows = pipe(base, HashMap.removeMany(frame.remove), HashMap.setMany(frame.upsert))
		const projection = update(
			Boolean.match(reset, {onFalse: () => last?.projection ?? empty(), onTrue: empty}),
			frame,
			base
		)
		return Effect.succeed([
			Option.some({projection, revision: frame.revision, rows}),
			[value(projection, {rows, status: frame.status})]
		] as const)
	})
}

export function machineHistoryFrames<E, R>(source: Stream.Stream<MachineHistoryFrame, E, R>) {
	return applyFrames(
		source,
		Function.constUndefined,
		Function.constUndefined,
		(_projection, snapshot) =>
			({...snapshot.status, samples: Array.map(ordered(snapshot.rows), entry => entry[1])}) satisfies MachineHistory
	)
}

type ProcessFrame = HistoryFrame<ProcessTracks, AppHistoryFrame['status']>
type Usage = ProcessTracks[number]
// Each track is indexed by time; replacing or aging out a row updates only its own tracks.
type Tracks = HashMap.HashMap<string, HistoryRows<Usage>>

function updateTracks(tracks: Tracks, frame: ProcessFrame, previous: HistoryRows<ProcessTracks>) {
	const trimmed = Array.reduce([...frame.remove, ...Array.map(frame.upsert, row => row[0])], tracks, (current, key) =>
		pipe(
			HashMap.get(previous, key),
			Option.getOrElse(Array.empty<Usage>),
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
				pipe(known, Option.getOrElse(HashMap.empty<number, Usage>), HashMap.set(entry[0], row), Option.some)
			)
		)
	)
}

type PresentedTrack = AppHour['processes'][number]
const trackViews = new WeakMap<HistoryRows<Usage>, Option.Option<PresentedTrack>>()

function processViews(tracks: Tracks, time: DateTime.Utc) {
	return pipe(
		HashMap.values(tracks),
		Array.fromIterable,
		Array.map((rows: HistoryRows<Usage>) => {
			const saved = trackViews.get(rows)
			if (saved !== undefined) return saved
			const sorted = ordered(rows)
			const view = pipe(
				sorted,
				Array.head,
				Option.map(
					entry =>
						({
							key: entry[1].key,
							label: entry[1].label,
							samples: Array.map(sorted, row => ({
								...Struct.pick(row[1], ['cpu', 'memory']),
								time: DateTime.makeUnsafe(row[0])
							}))
						}) satisfies PresentedTrack
				)
			)
			trackViews.set(rows, view)
			return view
		}),
		Array.getSomes,
		Array.sort(
			pipe(
				Order.Number,
				Order.mapInput((track: PresentedTrack) => DateTime.toEpochMillis(track.samples[0]?.time ?? time)),
				Order.combine(Order.mapInput(Order.String, track => track.key))
			)
		)
	)
}

export function packAppHistory(
	frame: Omit<AppHistoryFrame, 'upsert'> & {readonly upsert: readonly (readonly [number, ProcessTracks])[]}
) {
	return {
		...frame,
		upsert: processViews(updateTracks(HashMap.empty(), frame, HashMap.empty()), frame.status.time)
	} satisfies AppHistoryFrame
}

export function appHistoryFrames<E, R>(source: Stream.Stream<AppHistoryFrame, E, R>) {
	return applyFrames(
		Stream.map(
			source,
			frame =>
				({
					...frame,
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
										Option.getOrElse(Array.empty<Usage>),
										Array.append({...Struct.pick(track, ['key', 'label']), ...Struct.pick(sample, ['cpu', 'memory'])})
									)
								)
							})
						),
						HashMap.toEntries
					)
				}) satisfies ProcessFrame
		),
		HashMap.empty<string, HistoryRows<Usage>>,
		updateTracks,
		(tracks, snapshot) =>
			({...snapshot.status, processes: processViews(tracks, snapshot.status.time)}) satisfies AppHour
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

// A trace sums the original processes with the same executable, independently of parentage.
export function processTrackUsage(rows: readonly Process[]) {
	return pipe(
		rows,
		Array.groupBy(row => processKey(row.label)),
		Record.toEntries,
		Array.map(group => {
			const measured = Array.flatMap(group[1], row => Option.toArray(row.cpu))
			return {
				cpu: Option.liftPredicate(Number.sumAll(measured), () => measured.length === group[1].length),
				key: group[0],
				label: group[1][0].label,
				memory: Number.sumAll(Array.map(group[1], row => row.memory))
			}
		})
	) satisfies ProcessTracks
}

// Rollups don't locate their gaps; never paint the whole interval when only a fraction was measured.
export function sampleSpan(samples: readonly Sample[], sample: Sample, index: number, coverage: Duration.Duration) {
	const start = DateTime.toEpochMillis(sample.since)
	const before = pipe(
		samples,
		Array.get(index - 1),
		Option.match({onNone: () => start - 1000, onSome: previous => DateTime.toEpochMillis(previous.time)})
	)
	const joined = Boolean.match(start - before < 1500, {onFalse: () => start - 1000, onTrue: Function.constant(before)})
	const measured = DateTime.toEpochMillis(sample.time) - Duration.toMillis(coverage)

	return {
		from: DateTime.makeUnsafe(
			Boolean.match(measured > joined + 500, {onFalse: Function.constant(joined), onTrue: Function.constant(measured)})
		),
		time: sample.time
	}
}
