import {
	Array,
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
	HashSet,
	Layer,
	Metric,
	Option,
	Order,
	Predicate,
	PubSub,
	RcMap,
	Ref,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {Migrator, SqlClient} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {HistoryQuery, HistoryRead} from './contract.ts'
import type {
	AppSample,
	Disk,
	HistoryMinutes,
	HistoryPoint,
	MetricSource,
	ProcessMinute,
	Sample,
	Counters,
	Point
} from './contract.ts'
import {SERIES, alignedSamples, expired, EMPTY_HISTORY, historySamples, rollup, updateHistory} from './history.ts'
import {watchJournal, watchStarts} from './journal.ts'
import {machineSampler} from './machine-sampler.ts'
import {migrations} from './migrations.ts'
import {STORAGE_INTERVAL} from './owned-storage.ts'
import {joinReading, keyedMinutes, makeAppHistories, minuteKey} from './processes.ts'
import type {ProcessUpdate} from './processes.ts'
import {
	chartWindow,
	historyFrames,
	listedPoints,
	minuteOf,
	oldestMinute,
	packMachineHistory,
	sameHistoryInfo
} from './shared.ts'
import {storageSampler} from './storage-sampler.ts'
import {makeStore} from './storage.ts'

import type {AppId} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {listedApps} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

// Metric flushes by how they ended.
const flushes = Metric.counter('deploy.metric.flushes', {description: 'Metric flushes by outcome'})

const asHistoryError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause: Option.some(cause), message: 'The resource history could not be read or written.'})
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
		const writes = yield* Semaphore.make(1)
		// The process minutes not saved yet, and the running one.
		const processMinutes = yield* Ref.make(keyedMinutes([]))
		// A reading can be of a minute already saved and let go: one taken just before the minute ended, after a clock stepped back or before a restart. It joins what that minute stored.
		const joinProcesses = Effect.fnUntraced(function* (current: Parameters<typeof joinReading>[1]) {
			const minute = minuteOf(current.time)
			const held = yield* Ref.get(processMinutes)
			const apps = pipe(
				current.readings,
				Array.map(Struct.get('app')),
				Array.dedupe,
				Array.filter(app => !HashMap.has(held, minuteKey({app, minute})))
			)
			const stored = yield* Array.isArrayNonEmpty(apps)
				? asHistoryError(store.listAppsMinute({apps, minute}))
				: Effect.succeed(Array.empty<ProcessMinute>())
			const [rows, joined] = joinReading(HashMap.setMany(held, HashMap.toEntries(keyedMinutes(stored))), current)
			yield* Ref.set(processMinutes, joined)
			yield* PubSub.publish(processChanges, {error: Option.none(), rows})
		})
		const sampleProcesses = Effect.catch(
			detached(
				'Metrics.collectProcesses',
				withOutcome(
					Effect.gen(function* () {
						const current = yield* Effect.withSpan(inventory.appProcesses, 'Metrics.sampleProcesses')
						yield* joinProcesses(current).pipe(Effect.uninterruptible, writes.withPermits(1))
					})
				),
				{sampled: false}
			),
			error =>
				Effect.andThen(
					Effect.logWarning('Process history could not be sampled', error),
					PubSub.publish(processChanges, {error: Option.some(error.message), rows: []})
				)
		)
		const recent = yield* Ref.make(Option.none<Point>())
		const lastCounters = yield* Ref.make(Option.none<Counters>())
		// Keep the raw reading apart from range buckets, whose latest point is an average.
		const latest = yield* Ref.make<{disks: readonly Disk[]; latestCpu: Option.Option<number>; load: readonly number[]}>(
			{disks: [], latestCpu: Option.none(), load: []}
		)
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
		const appStorage = yield* storageSampler(inventory, fs)
		const pending = yield* Ref.make<readonly Sample[]>(yield* asHistoryError(store.listBuckets(yield* DateTime.now)))
		const machineChanges = yield* PubSub.unbounded<readonly Sample[]>()
		const sortApps = Option.map(Array.sort(Order.mapInput(Order.String, (app: AppSample) => app.id)))
		const collect = Effect.gen(function* () {
			const time = yield* DateTime.now
			const inBucket = Filter.fromPredicate((row: Sample) => sameBucket(row, time))
			const measurement = yield* sampler.measure(
				time,
				yield* Ref.get(sampler.storage),
				yield* Ref.get(lastCounters),
				yield* appStorage.latest
			)
			yield* Ref.set(lastCounters, Option.some(measurement.current))
			yield* Ref.set(recent, Option.some(measurement.value.point))
			yield* Ref.modify(pending, rows => {
				const [current, completed] = Array.partition(rows, inBucket)
				const changed = Array.map(rollup(measurement.value.point, current), Struct.evolve({apps: sortApps}))
				return Tuple.make(changed, [...completed, ...changed])
			}).pipe(
				Effect.tap(
					Ref.set(latest, {
						disks: measurement.value.disks,
						latestCpu: measurement.value.point.cpu,
						load: measurement.value.load
					})
				),
				Effect.flatMap(changed => PubSub.publish(machineChanges, changed)),
				Effect.uninterruptible,
				writes.withPermits(1)
			)
			yield* report('sample', Option.none())
		}).pipe(
			Effect.tapError(cause => Effect.logWarning('Metrics could not be sampled', cause)),
			Effect.catch(error =>
				pipe(recent, Ref.set(Option.none()), Effect.andThen(report('sample', Option.some(error.message))))
			)
		)
		// A save that keeps failing holds no bucket its range has already dropped, so the backlog stays bounded.
		// A running bucket of a quarter-hour or longer hardly moves in ten seconds, so it is saved with `everything`, once a minute and at the end.
		function flush(options: {readonly everything: boolean}) {
			return pipe(
				detached(
					'Metrics.flush',
					withOutcome(
						Effect.gen(function* () {
							const started = yield* DateTime.now
							const [rows, held] = Array.partition(
								yield* Ref.get(pending),
								Filter.fromPredicate(
									(row: Sample) =>
										options.everything || Duration.isLessThan(row.step, SERIES[1440]) || !sameBucket(row, started)
								)
							)
							const processes = yield* Ref.get(processMinutes)
							const saved = yield* Effect.exit(
								Effect.gen(function* () {
									if (Array.isReadonlyArrayNonEmpty(rows)) yield* store.saveSamples(rows)
									yield* store.saveProcessMinutes(Array.fromIterable(HashMap.values(processes)))
								}).pipe(
									sql.withTransaction,
									asHistoryError,
									Effect.withSpan('Metrics.save', {
										attributes: {buckets: rows.length, processes: HashMap.size(processes)}
									})
								)
							)
							const time = yield* DateTime.now
							yield* Ref.set(
								processMinutes,
								HashMap.filter(processes, row =>
									Exit.isSuccess(saved) ? row.minute === minuteOf(time) : row.minute >= oldestMinute(time)
								)
							)
							yield* Ref.set(pending, [
								...held,
								...Array.filter(rows, row => (Exit.isSuccess(saved) ? sameBucket(row, time) : !expired(row, time)))
							])
							yield* Metric.update(
								Metric.withAttributes(flushes, {outcome: Exit.isSuccess(saved) ? 'ok' : 'failed'}),
								1
							)
							return yield* saved
						})
					),
					{sampled: false}
				),
				writes.withPermits(1),
				Effect.andThen(report('save', Option.none())),
				Effect.tapError(cause => report('save', Option.some(cause.message))),
				Effect.ignore({log: 'Error', message: 'Resource history could not be saved'})
			)
		}
		// The wall clock read beside the monotonic one, and since when the two have kept pace: history is pruned only by a wall clock that has kept time for ten minutes, so a clock stepped ahead and then corrected deletes nothing.
		const reading = Effect.gen(function* () {
			const monotonic = Duration.nanos(yield* Clock.monotonicTimeNanos)
			const wall = yield* DateTime.now
			return {monotonic, wall}
		})
		const steady = yield* Ref.make(yield* reading)
		const prune = detached(
			'Metrics.prune',
			withOutcome(
				Effect.gen(function* () {
					const current = yield* reading
					const since = yield* Ref.updateAndGet(steady, last => {
						// The wall time the last reading would show had both clocks kept pace since; a drift past a minute starts over.
						const held = DateTime.subtractDuration(current.wall, Duration.subtract(current.monotonic, last.monotonic))
						return pipe(last.wall, DateTime.distance(held), Duration.abs, Duration.isGreaterThan(Duration.minutes(1)))
							? current
							: {...last, wall: held}
					})
					if (pipe(current.monotonic, Duration.subtract(since.monotonic), Duration.isLessThan(Duration.minutes(10)))) {
						return yield* Effect.logDebug('The wall clock moved recently; history is kept until it holds')
					}
					const now = yield* DateTime.now
					yield* store
						.deleteExpired(now)
						.pipe(Effect.andThen(store.deleteExpiredProcesses(oldestMinute(now))), sql.withTransaction, asHistoryError)
				})
			)
		)

		// The first sample doesn't wait for df: its disks arrive with the first answer.
		yield* collect
		// Registered before the collectors: their scoped fibers stop before the final commit.
		yield* Effect.addFinalizer(() => flush({everything: true}))
		// The samplers run every few seconds for the life of the app: a trace each was nine in ten of every app's traces, so their traces stay unsampled; their SQL still counts in the metrics, and failures still log.
		yield* collect.pipe(
			Effect.withSpan('Metrics.collect', {root: true, sampled: false}),
			Effect.schedule(Schedule.fixed(Duration.seconds(1))),
			Effect.forkScoped
		)
		yield* Effect.forEach(
			Array.range(1, 6),
			turn => Effect.andThen(Effect.sleep(Duration.seconds(10)), flush({everything: turn === 6})),
			{concurrency: 1, discard: true}
		).pipe(Effect.forever, Effect.forkScoped)
		yield* sampleProcesses.pipe(Effect.repeat(Schedule.spaced(Duration.seconds(5))), Effect.forkScoped)
		yield* sampler.refreshStorage.pipe(Effect.repeat(Schedule.spaced(Duration.seconds(30))), Effect.forkScoped)
		// Each workload's disk space is walked at most every ten minutes, and a costly walk less often still.
		yield* appStorage.refresh.pipe(Effect.repeat(Schedule.spaced(STORAGE_INTERVAL)), Effect.forkScoped)
		// Expired points go every minute.
		yield* prune.pipe(
			Effect.ignore({log: 'Error', message: 'Expired resource history could not be deleted'}),
			Effect.schedule(Schedule.spaced(Duration.minutes(1))),
			Effect.forkScoped
		)

		const projection = Effect.fnUntraced(function* (
			minutes: HistoryMinutes,
			previous: typeof EMPTY_HISTORY,
			drain: Effect.Effect<readonly (readonly Sample[])[]>
		) {
			yield* Effect.annotateCurrentSpan({minutes})
			const range = Duration.minutes(minutes)
			const step = SERIES[minutes]
			const inSeries = Predicate.mapInput(Duration.equals(step), (row: Sample) => row.step)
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
			const status = {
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
				machineChanges.pipe(
					PubSub.subscribe,
					Effect.map(subscription =>
						Stream.mapAccumEffect(
							Stream.tick(
								minutes === 60
									? Duration.seconds(5)
									: pipe(Duration.minutes(minutes), Duration.divideUnsafe(60), Duration.min(Duration.seconds(30)))
							),
							() => ({
								history: EMPTY_HISTORY,
								shown: {listed: HashSet.empty<AppId>(), points: new WeakMap<Sample, HistoryPoint>()}
							}),
							Effect.fnUntraced(function* (previous) {
								const next = yield* projection(minutes, previous.history, PubSub.takeUpTo(subscription, Infinity))
								const [shown, points] = listedPoints(
									previous.shown,
									next,
									listedApps((yield* inventory.snapshot).items)
								)
								return Tuple.make({history: next.state, shown}, [points])
							})
						)
					),
					Stream.unwrap,
					Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
				)
		})
		const watchApp = yield* makeAppHistories(
			Effect.fn('Metrics.processHistory')(function* (input) {
				// Read before the stored rows: a save moves a row from here to there, never back.
				const held = pipe(
					HashMap.values(yield* Ref.get(processMinutes)),
					Array.fromIterable,
					Array.filter(row => row.app === input.app && row.minute >= input.from)
				)
				return [...(yield* asHistoryError(store.listProcessMinutes(input))), ...held]
			}),
			processChanges,
			watchJournal(spawner, inventory.restarts)
		)
		// One journal follow however many lists watch.
		const starts = yield* Stream.share(watchStarts(spawner, inventory.starts), {
			capacity: 1,
			replay: 1,
			strategy: 'sliding'
		})
		return {
			// The newest disk reading of every listed workload, none before the first.
			appStorage: appStorage.latest,
			read: Effect.fn('Metrics.read')(function* (query: HistoryQuery) {
				const current = yield* projection(
					yield* asHistoryError(Schema.encodeEffect(HistoryQuery.fields.minutes)(query.minutes)),
					EMPTY_HISTORY,
					Effect.succeed([])
				)
				return HistoryRead.make({
					...current.status,
					samples: historySamples(current.rows),
					slots: alignedSamples(current.rows, query.minutes, current.status.time)
				})
			}),
			recent: Effect.gen(function* () {
				const now = yield* DateTime.now
				const disks = yield* HashMap.has(yield* Ref.get(problems), 'disks')
					? Effect.succeed([])
					: Ref.get(sampler.storage)
				const point = Option.filter(
					yield* Ref.get(recent),
					sample =>
						DateTime.isLessThanOrEqualTo(sample.time, now) &&
						DateTime.isGreaterThan(sample.time, DateTime.subtract(now, {seconds: 5}))
				)
				return {disks, point}
			}),
			watch: (query: HistoryQuery) =>
				Stream.map(
					historyFrames(
						query.minutes.pipe(
							Schema.encodeEffect(HistoryQuery.fields.minutes),
							asHistoryError,
							Effect.flatMap(minutes => RcMap.get(histories, minutes)),
							Stream.unwrap
						),
						{sameStatus: sameHistoryInfo}
					),
					packMachineHistory
				),
			watchApp,
			watchStarts: starts
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'metrics_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
