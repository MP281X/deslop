import {
	Array,
	Boolean,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Filter,
	Function,
	HashMap,
	Layer,
	Option,
	Order,
	PubSub,
	RcMap,
	Record,
	Ref,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	Struct,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {Migrator, SqlClient} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {HistoryQuery, ProcessSample} from './contract.ts'
import type {AppSample, Disk, HistoryMinutes, MachineHistory, MetricSource, Sample, Counters} from './contract.ts'
import {
	SERIES,
	alignedSamples,
	expired,
	EMPTY_HISTORY,
	historySamples,
	resolution,
	rollup,
	updateHistory
} from './history.ts'
import {watchJournal} from './journal.ts'
import {machineSampler} from './machine-sampler.ts'
import {migrations} from './migrations.ts'
import {makeAppHistories} from './processes.ts'
import type {ProcessUpdate, ReadProcesses} from './processes.ts'
import {chartWindow, historyFrames, processTrackUsage, sameHistoryInfo} from './shared.ts'
import type {HistorySnapshot} from './shared.ts'
import {makeStore} from './storage.ts'

import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'

const asHistoryError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause, message: 'The resource history could not be read or written.'})
)

function sameBucket(row: Sample, time: DateTime.Utc) {
	const step = Duration.toMillis(row.step)
	return Math.floor(DateTime.toEpochMillis(row.since) / step) === Math.floor(DateTime.toEpochMillis(time) / step)
}

export class Metrics extends Context.Service<Metrics>()('@deslop/deploy/metrics/server/Metrics', {
	make: Effect.gen(function* () {
		const inventory = yield* Inventory
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const fs = yield* FileSystem.FileSystem
		const sql = yield* SqlClient.SqlClient
		const store = makeStore(sql)

		const processChanges = yield* PubSub.unbounded<ProcessUpdate>()
		const collectProcesses = pipe(
			Effect.gen(function* () {
				const current = yield* Effect.withSpan(inventory.appProcesses, 'Metrics.sampleProcesses')
				const rows = pipe(
					current.readings,
					Array.groupBy(reading => reading.app),
					Record.values,
					Array.map(group =>
						ProcessSample.make({
							app: group[0].app,
							processes: pipe(group, Array.map(Struct.get('process')), processTrackUsage),
							time: current.time
						})
					)
				)
				yield* Effect.uninterruptible(
					Effect.gen(function* () {
						if (Array.isReadonlyArrayNonEmpty(rows)) {
							yield* Effect.withSpan(asHistoryError(store.saveProcessSamples(rows)), 'Metrics.flushProcesses', {
								attributes: {buckets: rows.length}
							})
						}
						yield* PubSub.publish(processChanges, {error: Option.none(), rows})
					})
				)
			}),
			Effect.withSpan('Metrics.collectProcesses'),
			Effect.catch(error =>
				Effect.andThen(
					Effect.logWarning('Process history could not be sampled', error),
					PubSub.publish(processChanges, {error: Option.some(error.message), rows: []})
				)
			)
		)
		const lastCounters = yield* Ref.make(Option.none<Counters>())
		// Keep the raw reading apart from range buckets, whose latest point is an average.
		const latest = yield* Ref.make<{disks: readonly Disk[]; latestCpu?: number; load: readonly number[]}>({
			disks: [],
			load: []
		})
		// Each source's last failure, cleared only by that source's next success, so a good sample never hides a failed save.
		const problems = yield* Ref.make(HashMap.empty<MetricSource, string>())
		function report(source: MetricSource, problem: Option.Option<string>) {
			return Ref.update(problems, current =>
				Option.match(problem, {
					onNone: () => HashMap.remove(current, source),
					onSome: message => HashMap.set(current, source, message)
				})
			)
		}
		const sampler = yield* machineSampler(fs, report)
		const pending = yield* Ref.make<readonly Sample[]>(yield* asHistoryError(store.listBuckets(yield* DateTime.now)))
		const writes = yield* Semaphore.make(1)
		const machineChanges = yield* PubSub.unbounded<readonly Sample[]>()
		const sortApps = Option.map(Array.sort(Order.mapInput(Order.String, (app: AppSample) => app.id)))
		const collect = pipe(
			Effect.gen(function* () {
				const time = yield* DateTime.now
				const inBucket = Filter.fromPredicate((row: Sample) => sameBucket(row, time))
				const measurement = yield* sampler.measure(time, yield* Ref.get(sampler.storage), yield* Ref.get(lastCounters))
				yield* Ref.set(lastCounters, Option.some(measurement.current))
				yield* pipe(
					Ref.modify(pending, rows => {
						const [current, completed] = Array.partition(rows, inBucket)
						const changed = Array.map(rollup(measurement.value.point, current), Struct.evolve({apps: sortApps}))
						return [changed, [...completed, ...changed]] as const
					}),
					Effect.tap(
						Ref.set(latest, {
							disks: measurement.value.disks,
							...Option.match(measurement.value.point.cpu, {onNone: () => ({}), onSome: value => ({latestCpu: value})}),
							load: measurement.value.load
						})
					),
					Effect.flatMap(changed => PubSub.publish(machineChanges, changed)),
					Effect.uninterruptible,
					writes.withPermits(1)
				)
				yield* report('sample', Option.none())
			}),
			Effect.tapError(cause => Effect.logWarning('Metrics could not be sampled', cause)),
			Effect.catch(error => report('sample', Option.some(error.message)))
		)
		// A save that keeps failing holds no bucket its range has already dropped, so the backlog stays bounded.
		const flush = pipe(
			Effect.gen(function* () {
				const rows = yield* Ref.get(pending)
				const saved = yield* Effect.exit(
					Effect.gen(function* () {
						if (Array.isReadonlyArrayNonEmpty(rows)) {
							yield* pipe(
								store.saveSamples(rows),
								sql.withTransaction,
								asHistoryError,
								Effect.withSpan('Metrics.flush', {attributes: {buckets: rows.length}})
							)
						}
					})
				)
				const time = yield* DateTime.now
				yield* Ref.set(
					pending,
					Array.filter(rows, row =>
						Boolean.match(Exit.isSuccess(saved), {
							onFalse: () => !expired(row, time),
							onTrue: () => sameBucket(row, time)
						})
					)
				)
				return yield* saved
			}),
			writes.withPermits(1),
			Effect.andThen(report('save', Option.none())),
			Effect.tapError(cause => report('save', Option.some(cause.message))),
			Effect.ignore({log: 'Error', message: 'Resource history could not be saved'})
		)
		// The wall clock's offset from the monotonic one, and since when it has held: history is pruned only by a wall clock that has kept time for ten minutes, so a clock stepped ahead and then corrected deletes nothing.
		const offset = Effect.gen(function* () {
			const monotonic = Duration.toMillis(Duration.nanos(yield* Clock.monotonicTimeNanos))
			return {monotonic, offset: (yield* Clock.currentTimeMillis) - monotonic}
		})
		const steady = yield* Ref.make(yield* offset)
		const prune = Effect.gen(function* () {
			const current = yield* offset
			const since = yield* Ref.updateAndGet(steady, last =>
				Boolean.match(Math.abs(current.offset - last.offset) > 60_000, {
					onFalse: () => ({...last, offset: current.offset}),
					onTrue: () => current
				})
			)
			if (current.monotonic - since.monotonic < Duration.toMillis(Duration.minutes(10))) {
				return yield* Effect.logDebug('The wall clock moved recently; history is kept until it holds')
			}
			const now = yield* DateTime.now
			yield* pipe(
				store.deleteExpired(now),
				Effect.andThen(store.deleteProcessSamples(DateTime.subtractDuration(now, Duration.hours(1)))),
				sql.withTransaction,
				asHistoryError,
				Effect.withSpan('Metrics.prune')
			)
		})

		// The first sample doesn't wait for df: its disks arrive with the first answer.
		yield* collect
		// Registered before the collectors: their scoped fibers stop before the final commit.
		yield* Effect.addFinalizer(() => flush)
		yield* pipe(collect, Effect.schedule(Schedule.fixed(Duration.seconds(1))), Effect.forkScoped)
		yield* pipe(flush, Effect.schedule(Schedule.fixed(Duration.seconds(10))), Effect.forkScoped)
		yield* pipe(collectProcesses, Effect.repeat(Schedule.spaced(Duration.seconds(5))), Effect.forkScoped)
		yield* pipe(sampler.refreshStorage, Effect.repeat(Schedule.spaced(Duration.seconds(30))), Effect.forkScoped)
		// Expired points go every minute.
		yield* pipe(
			prune,
			Effect.ignore({log: 'Error', message: 'Expired resource history could not be deleted'}),
			Effect.schedule(Schedule.spaced(Duration.minutes(1))),
			Effect.forkScoped
		)

		type Status = Omit<MachineHistory, 'samples'>
		type Snapshot = HistorySnapshot<Sample, Status>
		function literal(query: HistoryQuery) {
			return asHistoryError(Schema.encodeEffect(HistoryQuery.fields.minutes)(query.minutes))
		}
		const projection = Effect.fn('Metrics.project')(function* (
			minutes: HistoryMinutes,
			previous: typeof EMPTY_HISTORY,
			drain: Effect.Effect<readonly (readonly Sample[])[]>
		) {
			yield* Effect.annotateCurrentSpan({minutes})
			const range = Duration.minutes(minutes)
			const step = SERIES[minutes]
			function inSeries(row: Sample) {
				return Duration.equals(row.step, step)
			}
			const observed = yield* writes.withPermits(1)(
				Effect.gen(function* () {
					const time = yield* DateTime.now
					const committed = yield* drain

					if (!Option.match(previous.time, {onNone: Function.constTrue, onSome: at => DateTime.isLessThan(time, at)})) {
						return {state: updateHistory(previous, Array.filter(Array.flatten(committed), inSeries), range, time), time}
					}
					const stored = yield* asHistoryError(
						store.listSeries({after: DateTime.subtractDuration(chartWindow(range, time).start, step), step})
					)
					return {
						state: updateHistory(
							EMPTY_HISTORY,
							[...stored, ...Array.filter(yield* Ref.get(pending), inSeries)],
							range,
							time
						),
						time
					}
				})
			)
			const latestReading = yield* Ref.get(latest)
			const newest = HashMap.reduce(observed.state.slots, Option.none<DateTime.Utc>(), (known, point) =>
				Option.some(pipe(known, Option.getOrElse(Function.constant(point.time)), DateTime.max(point.time)))
			)
			const status: Status = {
				...latestReading,
				error: pipe(
					yield* Ref.get(problems),
					HashMap.toValues,
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(Array.join('; '))
				),
				stale: Option.match(newest, {
					onNone: Function.constTrue,
					onSome: at => pipe(at, DateTime.distance(observed.time), Duration.isGreaterThan(Duration.seconds(90)))
				}),
				time: observed.time
			}
			return {rows: observed.state.slots, state: observed.state, status}
		})
		const histories = yield* RcMap.make({
			lookup: (minutes: HistoryMinutes) =>
				Stream.share(
					Stream.unwrap(
						Effect.map(PubSub.subscribe(machineChanges), subscription =>
							Stream.mapAccumEffect(
								Stream.tick(
									Boolean.match(minutes === 60, {
										onFalse: () => Duration.min(resolution(Duration.minutes(minutes)), Duration.seconds(30)),
										onTrue: () => Duration.seconds(5)
									})
								),
								() => EMPTY_HISTORY,
								Effect.fnUntraced(function* (previous: typeof EMPTY_HISTORY) {
									const next = yield* projection(minutes, previous, PubSub.takeUpTo(subscription, Infinity))
									return [next.state, [next satisfies Snapshot]] as const
								})
							)
						)
					),
					{capacity: 1, replay: 1, strategy: 'sliding'}
				)
		})
		const readProcesses: ReadProcesses = Effect.fn('Metrics.processHistory')(input =>
			asHistoryError(store.listProcessSamples(input))
		)
		return {
			read: Effect.fn('Metrics.read')(function* (query: HistoryQuery) {
				const current = yield* projection(yield* literal(query), EMPTY_HISTORY, Effect.succeed([]))
				return {
					...current.status,
					samples: historySamples(current.rows),
					slots: alignedSamples(current.rows, query.minutes, current.status.time)
				}
			}),
			watch: (query: HistoryQuery) =>
				historyFrames(
					Stream.unwrap(Effect.flatMap(literal(query), minutes => RcMap.get(histories, minutes))),
					sameHistoryInfo
				),
			watchApp: yield* makeAppHistories(readProcesses, processChanges, watchJournal(spawner, inventory.restarts))
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'metrics_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
