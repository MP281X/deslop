import {
	Array,
	DateTime,
	Duration,
	Effect,
	Equal,
	Function,
	HashMap,
	HashSet,
	Iterable,
	Number,
	Option,
	Predicate,
	PubSub,
	RcMap,
	Record,
	Result,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {ProcessMinute, ProcessPeak} from './contract.ts'
import type {AppHistoryFrame, AppHour} from './contract.ts'
import {historyFrames, minuteOf, oldestMinute, packAppHistory, processTrackUsage, sameHistoryInfo} from './shared.ts'
import type {HistorySnapshot} from './shared.ts'

import {AppRequest} from '#inventory/contract.ts'
import type {Process, ProcessTrack} from '#inventory/contract.ts'
import type {DeployError} from '#machine/contract.ts'

const HOUR = Duration.hours(1)

type Status = AppHistoryFrame['status']
type Snapshot = HistorySnapshot<number, ProcessMinute['processes'], Status>

export type ProcessUpdate = {readonly error: Option.Option<string>; readonly rows: readonly ProcessMinute[]}

export type ReadProcesses = (input: {
	readonly app: AppRequest['id']
	readonly from: number
}) => Effect.Effect<readonly ProcessMinute[], DeployError>
export type WatchRestarts = (input: AppRequest) => Stream.Stream<Result.Result<AppHour['restarts'], DeployError>>

// What an app's minute holds once a reading joins it: every process seen in it, each at its highest. The same peaks stay the same value, so only what rose is sent and drawn again.
function joinPeaks(peaks: readonly ProcessPeak[], reading: readonly ProcessTrack[], time: DateTime.Utc) {
	const known = Record.fromIterableBy(peaks, Struct.get('key'))
	const read = Record.fromIterableBy(reading, Struct.get('key'))
	const joined = [
		...Array.map(peaks, peak => {
			const track = Option.getOrUndefined(Record.get(read, peak.key))
			if (Predicate.isUndefined(track)) return peak
			const cpu = Option.reduceCompact([peak.cpu, track.cpu], Option.none<number>(), (top, value) =>
				Option.some(Option.match(top, {onNone: () => value, onSome: Number.max(value)}))
			)
			const memory = Number.max(peak.memory, track.memory)
			if (memory === peak.memory && Equal.equals(cpu, peak.cpu)) return peak
			return ProcessPeak.make(Struct.assign(peak, {cpu, memory, time}))
		}),
		...pipe(
			reading,
			Array.filter(track => !Record.has(known, track.key)),
			Array.map(track => ProcessPeak.make(Struct.assign(track, {time})))
		)
	]
	return joined.length === peaks.length && Array.every(joined, (peak, index) => peak === peaks[index]) ? peaks : joined
}

export function minuteKey(row: {readonly app: AppRequest['id']; readonly minute: number}) {
	return `${row.minute}:${row.app}`
}

export function keyedMinutes(rows: readonly ProcessMinute[]) {
	return HashMap.fromIterable(Array.map(rows, row => Tuple.make(minuteKey(row), row)))
}

// One reading of every app, joined into the minutes held: the rows it changed or confirmed, then all of them.
export function joinReading(
	held: ReturnType<typeof keyedMinutes>,
	current: {
		readonly readings: readonly {readonly app: AppRequest['id']; readonly process: Process}[]
		readonly time: DateTime.Utc
	}
) {
	const minute = minuteOf(current.time)
	const rows = pipe(
		current.readings,
		Array.groupBy(Struct.get('app')),
		Record.values,
		Array.map(group => {
			const app = group[0].app
			const known = HashMap.get(held, minuteKey({app, minute}))
			const peaks = Option.match(known, {onNone: Array.empty<ProcessPeak>, onSome: Struct.get('processes')})
			const processes = joinPeaks(peaks, processTrackUsage(Array.map(group, Struct.get('process'))), current.time)
			return pipe(
				known,
				Option.filter(() => processes === peaks),
				Option.getOrElse(() => ProcessMinute.make({app, minute, processes}))
			)
		})
	)
	return Tuple.make(rows, HashMap.setMany(held, HashMap.toEntries(keyedMinutes(rows))))
}

export function makeAppHistories(read: ReadProcesses, changes: PubSub.PubSub<ProcessUpdate>, restarts: WatchRestarts) {
	return Effect.map(
		RcMap.make({
			lookup: Effect.fnUntraced(function* (id: AppRequest['id']) {
				type State = {
					readonly error: Option.Option<string>
					readonly readTime: Option.Option<DateTime.Utc>
					readonly rows: Snapshot['rows']
					readonly sampleError: Option.Option<string>
				}
				const initial: State = {
					error: Option.none(),
					readTime: Option.none(),
					rows: HashMap.empty(),
					sampleError: Option.none()
				}

				// The subscription is acquired before the first tick can read SQL.
				const processes = Stream.mapAccumEffect(
					changes.pipe(
						PubSub.subscribe,
						Effect.map(subscription =>
							Stream.fromSubscription(subscription).pipe(
								Stream.map(Option.some),
								// Without a reading only a minute's end or a restart leaving the hour changes anything.
								Stream.merge(Stream.as(Stream.tick('5 seconds'), Option.none<ProcessUpdate>()))
							)
						),
						Stream.unwrap
					),
					() => initial,
					Effect.fnUntraced(function* (state: State, update: Option.Option<ProcessUpdate>) {
						const time = yield* DateTime.now
						const newest = minuteOf(time)
						const from = oldestMinute(time)
						const next = yield* Option.match(state.readTime, {
							onNone: Function.constTrue,
							onSome: at => DateTime.isLessThan(time, at)
						})
							? Effect.match(read({app: id, from}), {
									onFailure: cause => ({...state, error: Option.some(cause.message)}),
									onSuccess: rows => ({
										...state,
										error: Option.none(),
										readTime: Option.some(time),
										rows: HashMap.fromIterable(Array.map(rows, row => Tuple.make(row.minute, row.processes)))
									})
								})
							: Effect.succeed(state)
						const updated = pipe(
							update,
							Option.map(Struct.get('rows')),
							Option.getOrElse(Array.empty<ProcessMinute>),
							Array.filter(row => row.app === id),
							Array.reduce(next.rows, (rows, row) => HashMap.set(rows, row.minute, row.processes))
						)
						// Only expired keys change on an idle tick. A clock reversal already reloaded the range.
						const rows = HashMap.removeMany(
							updated,
							Iterable.filter(HashMap.keys(updated), minute => minute < from)
						)
						const visible = Iterable.some(HashMap.keys(rows), minute => minute > newest)
							? HashMap.filter(rows, (_row, minute) => minute <= newest)
							: rows
						const sampleError = pipe(
							update,
							Option.map(Struct.get('error')),
							Option.getOrElse(() => next.sampleError)
						)
						return Tuple.make({...next, readTime: Option.map(next.readTime, () => time), rows, sampleError}, [
							{error: Option.orElse(next.error, () => sampleError), rows: visible, time}
						])
					})
				)
				const restartRows = Stream.mapEffect(restarts(AppRequest.make({id})), result =>
					Effect.map(DateTime.now, time => ({result, time}))
				)
				type AppState = Snapshot & {readonly ready: boolean}
				const empty: AppState = {
					ready: false,
					rows: HashMap.empty(),
					status: {
						processError: Option.none(),
						restartError: Option.none(),
						restartPending: true,
						restarts: [],
						time: DateTime.makeUnsafe(0)
					}
				}

				return yield* Stream.share(
					Stream.map(processes, process => (previous: AppState) => ({
						ready: true,
						rows: process.rows,
						status: {...previous.status, processError: process.error, time: process.time}
					})).pipe(
						Stream.merge(
							Stream.map(restartRows, restart => (previous: AppState) => ({
								...previous,
								status: {
									...previous.status,
									restartError: Option.map(Result.getFailure(restart.result), Struct.get('message')),
									restartPending: false,
									restarts: Result.getOrElse(restart.result, () => previous.status.restarts),
									time: DateTime.max(previous.status.time, restart.time)
								}
							}))
						),
						Stream.mapAccum(
							() => empty,
							(previous, update) => {
								const next = update(previous)
								if (!next.ready) return Tuple.make(next, [])
								const start = DateTime.subtractDuration(next.status.time, HOUR)
								const snapshot = {
									...next,
									status: {
										...next.status,
										restarts: Array.filter(
											next.status.restarts,
											at => DateTime.isGreaterThan(at, start) && DateTime.isLessThanOrEqualTo(at, next.status.time)
										)
									}
								}
								return [snapshot, [snapshot]]
							}
						)
					),
					{capacity: 1, replay: 1, strategy: 'sliding'}
				)
			})
		}),
		histories => (input: AppRequest) =>
			Stream.map(
				historyFrames(Stream.unwrap(RcMap.get(histories, input.id)), {
					narrow: (minute, sent) => {
						const held = HashSet.fromIterable(sent)
						return Array.filter(minute, peak => !HashSet.has(held, peak))
					},
					sameStatus: sameHistoryInfo
				}),
				packAppHistory
			)
	)
}
