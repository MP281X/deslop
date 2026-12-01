import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Effect,
	Equal,
	Function,
	HashMap,
	Option,
	PubSub,
	RcMap,
	Result,
	Stream,
	String,
	pipe
} from 'effect'

import type {AppHour, ProcessSample, ProcessTracks} from './contract.ts'
import {historyFrames, packAppHistory, sameHistoryInfo} from './shared.ts'
import type {HistoryRows, HistorySnapshot} from './shared.ts'

import {EXECUTABLE_TRACK_PREFIX} from '#inventory/contract.ts'
import type {AppRequest} from '#inventory/contract.ts'
import type {DeployError} from '#machine/contract.ts'

const HOUR = Duration.hours(1)

type Status = Omit<AppHour, 'processes'>
type Snapshot = HistorySnapshot<ProcessTracks, Status>

export type ProcessUpdate = {readonly error: Option.Option<string>; readonly rows: readonly ProcessSample[]}

export type ReadProcesses = (input: {
	app: AppRequest['id']
	after: DateTime.Utc
	now: DateTime.Utc
}) => Effect.Effect<readonly ProcessSample[], DeployError>
export type WatchRestarts = (input: AppRequest) => Stream.Stream<Result.Result<AppHour['restarts'], DeployError>>

function rowsOf(current: HistoryRows<ProcessTracks>, rows: readonly ProcessSample[]) {
	return Array.reduce(rows, current, (map, row) => {
		// Old keys and labels were derived from command arguments. Keep those rows on disk without publishing them.
		const processes = Array.filter(row.processes, track => String.startsWith(EXECUTABLE_TRACK_PREFIX)(track.key))
		const key = DateTime.toEpochMillis(row.time)
		if (Array.isArrayEmpty(processes)) return HashMap.remove(map, key)
		if (pipe(map, HashMap.get(key), Option.exists(Equal.equals(processes)))) return map
		return HashMap.set(map, key, processes)
	})
}

function appSnapshot(
	input: AppRequest,
	read: ReadProcesses,
	changes: PubSub.PubSub<ProcessUpdate>,
	restarts: WatchRestarts
) {
	const processes = Stream.unwrap(
		Effect.gen(function* () {
			// Subscribe before reading SQL so the initial range and the first committed update cannot leave a gap.
			const subscription = yield* PubSub.subscribe(changes)
			type State = {
				readonly readTime: Option.Option<DateTime.Utc>
				readonly error: Option.Option<string>
				readonly sampleError: Option.Option<string>
				readonly rows: HistoryRows<ProcessTracks>
			}
			const initial: State = {
				error: Option.none(),
				readTime: Option.none(),
				rows: HashMap.empty(),
				sampleError: Option.none()
			}

			return pipe(
				pipe(subscription, Stream.fromSubscription, Stream.map(Option.some)),
				Stream.merge(Stream.as(Stream.tick('1 second'), Option.none<ProcessUpdate>())),
				Stream.mapAccumEffect(
					() => initial,
					(state, update) =>
						Effect.gen(function* () {
							const time = yield* DateTime.now
							const after = DateTime.subtractDuration(time, HOUR)
							const next = yield* pipe(
								state.readTime,
								Option.match({onNone: Function.constTrue, onSome: at => DateTime.isLessThan(time, at)}),
								Boolean.match({
									onFalse: () => Effect.succeed(state),
									onTrue: () =>
										Effect.match(read({after, app: input.id, now: time}), {
											onFailure: cause => ({...state, error: Option.some(cause.message)}),
											onSuccess: rows => ({
												...state,
												error: Option.none(),
												readTime: Option.some(time),
												rows: rowsOf(HashMap.empty(), rows)
											})
										})
								})
							)
							const incoming = pipe(
								update,
								Option.map(value => Array.filter(value.rows, row => row.app === input.id)),
								Option.getOrElse(Array.empty<ProcessSample>)
							)
							const rows = HashMap.filter(
								rowsOf(next.rows, incoming),
								(_row, key) => key > DateTime.toEpochMillis(after)
							)
							const visible = HashMap.filter(rows, (_row, key) => key <= DateTime.toEpochMillis(time))
							const sampleError = pipe(
								update,
								Option.map(value => value.error),
								Option.getOrElse(() => next.sampleError)
							)
							return [
								{...next, readTime: Option.map(next.readTime, () => time), rows, sampleError},
								[{error: Option.orElse(next.error, () => sampleError), rows: visible, time}]
							] as const
						})
				)
			)
		})
	)
	const restartRows = Stream.mapEffect(restarts(input), result => Effect.map(DateTime.now, time => ({result, time})))
	type AppState = Snapshot & {readonly ready: boolean}
	const empty: AppState = {
		ready: false,
		rows: HashMap.empty(),
		status: {processError: Option.none(), restartError: Option.none(), restarts: [], time: DateTime.makeUnsafe(0)}
	}
	const processUpdates = Stream.map(processes, process => (previous: AppState) => ({
		ready: true,
		rows: process.rows,
		status: {...previous.status, processError: process.error, time: process.time}
	}))
	const restartUpdates = Stream.map(restartRows, restart => (previous: AppState) => ({
		...previous,
		status: {
			...previous.status,
			restartError: Option.map(Result.getFailure(restart.result), error => error.message),
			restarts: Result.getOrElse(restart.result, () => previous.status.restarts),
			time: DateTime.max(previous.status.time, restart.time)
		}
	}))
	return pipe(
		processUpdates,
		Stream.merge(restartUpdates),
		Stream.mapAccum(
			() => empty,
			(previous, update) => {
				const next = update(previous)
				if (!next.ready) return [next, []] as const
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
	)
}

export const makeAppHistories = Effect.fnUntraced(function* (
	read: ReadProcesses,
	changes: PubSub.PubSub<ProcessUpdate>,
	restarts: WatchRestarts
) {
	const histories = yield* RcMap.make({
		lookup: (id: AppRequest['id']) =>
			Stream.share(appSnapshot({id}, read, changes, restarts), {capacity: 1, replay: 1, strategy: 'sliding'})
	})
	return (input: AppRequest) =>
		Stream.map(historyFrames(Stream.unwrap(RcMap.get(histories, input.id)), sameHistoryInfo), packAppHistory)
})
