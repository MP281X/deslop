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
	HashMap,
	Layer,
	Metric,
	Option,
	Order,
	Predicate,
	Ref,
	Schedule,
	Schema,
	Semaphore,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {HistoryQuery, HistoryRead} from './contract.ts'
import type {AppSample, Disk, MetricSource, Sample, Counters, Point} from './contract.ts'
import {SERIES, expired, rollup, slotsOf} from './history.ts'
import {machineSampler} from './machine-sampler.ts'
import {migrations} from './migrations.ts'
import {STORAGE_INTERVAL} from './owned-storage.ts'
import {chartWindow} from './shared.ts'
import {storageSampler} from './storage-sampler.ts'
import {makeStore} from './storage.ts'

import {Inventory} from '#inventory/server.ts'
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
		const fs = yield* FileSystem.FileSystem
		const sql = yield* SqlClient.SqlClient
		const store = makeStore(sql)

		const writes = yield* Semaphore.make(1)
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
			yield* Ref.update(pending, rows => {
				const [current, completed] = Array.partition(rows, inBucket)
				return [...completed, ...Array.map(rollup(measurement.value.point, current), Struct.evolve({apps: sortApps}))]
			}).pipe(
				Effect.tap(
					Ref.set(latest, {
						disks: measurement.value.disks,
						latestCpu: measurement.value.point.cpu,
						load: measurement.value.load
					})
				),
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
							const saved = yield* Effect.exit(
								Array.match(rows, {onEmpty: () => Effect.void, onNonEmpty: store.saveSamples}).pipe(
									sql.withTransaction,
									asHistoryError,
									Effect.withSpan('Metrics.save', {attributes: {buckets: rows.length}})
								)
							)
							const time = yield* DateTime.now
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
		const prune = Effect.gen(function* () {
			const current = yield* reading
			const since = yield* Ref.updateAndGet(steady, last => {
				// The wall time the last reading would show had both clocks kept pace since; a drift past a minute starts over.
				const held = DateTime.subtractDuration(current.wall, Duration.subtract(current.monotonic, last.monotonic))
				return pipe(last.wall, DateTime.distance(held), Duration.abs, Duration.isGreaterThan(Duration.minutes(1)))
					? current
					: {...last, wall: held}
			})
			if (pipe(current.monotonic, Duration.subtract(since.monotonic), Duration.isLessThan(Duration.minutes(10)))) {
				yield* Effect.logDebug('The wall clock moved recently; history is kept until it holds')
				return false
			}
			const now = yield* DateTime.now
			yield* store.deleteExpired(now).pipe(sql.withTransaction, asHistoryError)
			// Some point expires every minute, which is no news.
			return false
		})

		// The first sample doesn't wait for df: its disks arrive with the first answer.
		yield* collect
		// Registered before the collectors: their scoped fibers stop before the final commit.
		yield* Effect.addFinalizer(() => flush({everything: true}))
		// The samplers run every few seconds for the life of the app: a trace each was nine in ten of every app's traces, so their traces stay unsampled; their SQL still counts in the metrics, and failures still log.
		// oxlint-disable-next-line @deslop/lint/every-so-often -- One sample every five seconds on a fixed grid; its failures already show in the status, and nobody reads a trace of each.
		yield* collect.pipe(
			Effect.withSpan('Metrics.collect', {root: true, sampled: false}),
			Effect.schedule(Schedule.fixed(Duration.seconds(5))),
			Effect.forkScoped
		)
		// oxlint-disable-next-line @deslop/lint/every-so-often -- It saves those samples as one turn of six, and its failures show in the same status.
		yield* Effect.forEach(
			Array.range(1, 6),
			turn => Effect.andThen(Effect.sleep(Duration.seconds(10)), flush({everything: turn === 6})),
			{concurrency: 1, discard: true}
		).pipe(Effect.forever, Effect.forkScoped)
		yield* everySoOften(
			'Metrics.refreshStorage',
			{every: '30 seconds', failed: 'The disk sizes were not read'},
			Effect.as(sampler.refreshStorage, false)
		)
		// Each workload's disk space is walked at most every ten minutes, and a costly walk less often still.
		yield* everySoOften(
			'Metrics.refreshAppStorage',
			{every: STORAGE_INTERVAL, failed: 'The disk space of the workloads was not read'},
			Effect.as(appStorage.refresh, false)
		)
		// Expired points go every minute.
		yield* everySoOften(
			'Metrics.prune',
			{every: '1 minute', failed: 'Expired resource history could not be deleted'},
			prune
		)

		const read = Effect.fn('Metrics.read')(function* (query: HistoryQuery) {
			const minutes = yield* asHistoryError(Schema.encodeEffect(HistoryQuery.fields.minutes)(query.minutes))
			const inSeries = Predicate.mapInput(Duration.equals(SERIES[minutes]), (row: Sample) => row.step)
			// Nothing is saved between the two, so no point is missed or read twice.
			const [time, samples] = yield* writes.withPermits(1)(
				Effect.gen(function* () {
					const now = yield* DateTime.now
					const stored = yield* asHistoryError(
						store.listSeries({
							after: DateTime.subtractDuration(chartWindow(query.minutes, now).start, SERIES[minutes]),
							step: SERIES[minutes]
						})
					)
					return Tuple.make(now, [...stored, ...Array.filter(yield* Ref.get(pending), inSeries)])
				})
			)
			const slots = slotsOf(samples, query.minutes, time)
			const newestReading = yield* Ref.get(latest)
			const failed = yield* Ref.get(problems)
			return HistoryRead.make({
				...newestReading,
				error: pipe(
					failed,
					HashMap.toValues,
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(Array.join('; '))
				),
				slots,
				stale: !Array.some(Array.getSomes(slots), sample =>
					pipe(sample.time, DateTime.distance(time), Duration.isLessThanOrEqualTo(Duration.seconds(90)))
				),
				time
			})
		})
		return {
			// The newest disk reading of every listed workload, none before the first.
			appStorage: appStorage.latest,
			read,
			recent: Effect.gen(function* () {
				const now = yield* DateTime.now
				const disks = yield* HashMap.has(yield* Ref.get(problems), 'disks')
					? Effect.succeed([])
					: Ref.get(sampler.storage)
				const point = Option.filter(
					yield* Ref.get(recent),
					sample =>
						DateTime.isLessThanOrEqualTo(sample.time, now) &&
						DateTime.isGreaterThan(sample.time, DateTime.subtract(now, {seconds: 15}))
				)
				return {disks, point}
			})
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'metrics_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
