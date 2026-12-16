import {
	Array,
	DateTime,
	Duration,
	Effect,
	Equal,
	Function,
	HashMap,
	Iterable,
	Number,
	Record,
	Option,
	PubSub,
	RcMap,
	Result,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import type {AppHistoryFrame, AppHour, ProcessTotal, ProcessTracks, ProcessSample} from './contract.ts'
import {ProcessTrack} from './contract.ts'
import {historySlot} from './history.ts'
import {historyFrames, packAppHistory, processAverage, processKey, sameHistoryInfo} from './shared.ts'
import type {HistoryRows, HistorySnapshot} from './shared.ts'

import {AppRequest, EXECUTABLE_TRACK_PREFIX, ProcessLabel} from '#inventory/contract.ts'
import type {DeployError} from '#machine/contract.ts'

const HOUR = Duration.hours(1)

// The chart's oldest slot includes any visible part of the preceding slot.
// Weight by readings across hours, including the unpruned end of an hour.
export function processSlots(
	previous: HistoryRows<ProcessTracks>,
	totals: readonly ProcessTotal[],
	time: DateTime.Utc
) {
	const range = Duration.days(10)
	const start = DateTime.subtractDuration(time, range)
	return pipe(
		totals,
		Array.filter(row => DateTime.isGreaterThan(row.time, start) && DateTime.isLessThanOrEqualTo(row.time, time)),
		Array.groupBy(row => `${historySlot(range, time, row.time)}`),
		Record.values,
		Array.map(group => {
			const slot = historySlot(range, time, group[0].time)
			const readings = Number.sumAll(Array.map(group, Struct.get('readings')))
			const tracks = pipe(
				group,
				Array.groupBy(row => processKey(ProcessLabel.make(row))),
				Record.toEntries,
				Array.map(entry => {
					const [key, rows] = entry
					return ProcessTrack.make({
						...processAverage({
							cpu: Number.sumAll(Array.map(rows, Struct.get('cpu'))),
							memory: Number.sumAll(Array.map(rows, Struct.get('memory'))),
							readings,
							unread: Number.sumAll(Array.map(rows, Struct.get('unread')))
						}),
						key,
						label: ProcessLabel.make(rows[0])
					})
				})
			)
			const saved = HashMap.get(previous, slot)
			return Tuple.make(
				slot,
				pipe(
					saved,
					Option.filter(Equal.equals(tracks)),
					Option.getOrElse(() => tracks)
				)
			)
		}),
		HashMap.fromIterable
	)
}

type Status = AppHistoryFrame['status']
type Snapshot = HistorySnapshot<ProcessTracks, Status>

export type ProcessUpdate = {readonly error: Option.Option<string>; readonly rows: readonly ProcessSample[]}

export type ReadProcesses = (input: {
	after: DateTime.Utc
	app: AppRequest['id']
	now: DateTime.Utc
}) => Effect.Effect<readonly ProcessSample[], DeployError>
export type WatchRestarts = (input: AppRequest) => Stream.Stream<Result.Result<AppHour['restarts'], DeployError>>

function rowsOf(current: HistoryRows<ProcessTracks>, rows: readonly ProcessSample[]) {
	return Array.reduce(rows, current, (map, row) => {
		// Old keys and labels were derived from command arguments. Keep those rows on disk without publishing them.
		const processes = Array.filter(row.processes, track => String.startsWith(track.key, EXECUTABLE_TRACK_PREFIX))
		const key = DateTime.toEpochMillis(row.time)
		if (Array.isArrayEmpty(processes)) return HashMap.remove(map, key)
		if (pipe(map, HashMap.get(key), Option.exists(Equal.equals(processes)))) return map
		return HashMap.set(map, key, processes)
	})
}

export function makeAppHistories(read: ReadProcesses, changes: PubSub.PubSub<ProcessUpdate>, restarts: WatchRestarts) {
	return Effect.map(
		RcMap.make({
			lookup: Effect.fnUntraced(function* (id: AppRequest['id']) {
				type State = {
					readonly error: Option.Option<string>
					readonly readTime: Option.Option<DateTime.Utc>
					readonly rows: HistoryRows<ProcessTracks>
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
								Stream.merge(Stream.as(Stream.tick('1 second'), Option.none<ProcessUpdate>()))
							)
						),
						Stream.unwrap
					),
					() => initial,
					Effect.fnUntraced(function* (state: State, update: Option.Option<ProcessUpdate>) {
						const time = yield* DateTime.now
						const after = DateTime.subtractDuration(time, HOUR)
						const next = yield* Option.match(state.readTime, {
							onNone: Function.constTrue,
							onSome: at => DateTime.isLessThan(time, at)
						})
							? Effect.match(read({after, app: id, now: time}), {
									onFailure: cause => ({...state, error: Option.some(cause.message)}),
									onSuccess: rows => ({
										...state,
										error: Option.none(),
										readTime: Option.some(time),
										rows: rowsOf(HashMap.empty(), rows)
									})
								})
							: Effect.succeed(state)
						const incoming = pipe(
							update,
							Option.map(Struct.get('rows')),
							Option.getOrElse(Array.empty<ProcessSample>),
							Array.filter(row => row.app === id)
						)
						const oldest = DateTime.toEpochMillis(after)
						const newest = DateTime.toEpochMillis(time)
						// Only expired keys change on an idle tick. A clock reversal already reloaded the range.
						const updated = rowsOf(next.rows, incoming)
						const rows = HashMap.removeMany(
							updated,
							Iterable.filter(HashMap.keys(updated), key => key <= oldest)
						)
						const visible = Iterable.some(HashMap.keys(rows), key => key > newest)
							? HashMap.filter(rows, (_row, key) => key <= newest)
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
			Stream.map(historyFrames(Stream.unwrap(RcMap.get(histories, input.id)), sameHistoryInfo), packAppHistory)
	)
}
