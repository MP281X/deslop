import type {Schema} from 'effect'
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
	Option,
	Ref,
	Schedule,
	Semaphore,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {SqlClient} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {ageOf} from '@deslop/components/format'
import {layerMigrations} from '@deslop/runtime/server/migrations'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import type {MetricSource, Sample} from './contract.ts'
import {SERIES, expired, rollup, slotsOf, stepOf, withHeld} from './history.ts'
import {machineSampler} from './machine-sampler.ts'
import {migrations} from './migrations.ts'
import {makeStore} from './storage.ts'

import type {AppId} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

const asHistoryError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause: Option.some(cause), message: 'The resource history could not be read or written.'})
)

function sameBucket(row: Sample, time: DateTime.Utc) {
	const step = Duration.toMillis(row.step)
	return Math.floor(DateTime.toEpochMillis(row.since) / step) === Math.floor(DateTime.toEpochMillis(time) / step)
}

export class Metrics extends Context.Service<Metrics>()('@deslop/deploy/metrics/server/Metrics', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const sql = yield* SqlClient.SqlClient
		const store = makeStore(sql)

		const writes = yield* Semaphore.make(1)
		// Each source's last failure, cleared only by that source's next success, so a good sample never hides a failed save.
		const problems = yield* Ref.make(
			HashMap.empty<MetricSource, {readonly at: DateTime.Utc; readonly message: string}>()
		)
		const report = Effect.fnUntraced(function* (source: MetricSource, problem: Option.Option<string>) {
			const at = yield* DateTime.now
			yield* Ref.update(problems, current =>
				Option.match(problem, {
					onNone: () => HashMap.remove(current, source),
					onSome: message => (HashMap.has(current, source) ? current : HashMap.set(current, source, {at, message}))
				})
			)
		})
		const sampler = yield* machineSampler(fs, report)
		const opened = yield* DateTime.now
		// The stored point of each series that the next measurement joins.
		const pending = yield* pipe(
			SERIES,
			Effect.forEach(
				series =>
					store.listSeries({
						after: DateTime.subtractDuration(opened, series.step),
						apps: Option.none(),
						step: series.step
					}),
				{concurrency: 1}
			),
			asHistoryError,
			Effect.flatMap(found => Ref.make(Array.filter(Array.flatten(found), row => sameBucket(row, opened))))
		)
		const collect = Effect.gen(function* () {
			const time = yield* DateTime.now
			const inBucket = Filter.fromPredicate((row: Sample) => sameBucket(row, time))
			const point = yield* sampler.measure(time)
			yield* Ref.update(pending, rows => {
				const [current, completed] = Array.partition(rows, inBucket)
				return [...completed, ...rollup(point, current)]
			}).pipe(writes.withPermits(1))
			yield* report('sample', Option.none())
		}).pipe(
			Effect.tapError(cause => Effect.logWarning('Metrics could not be sampled', cause)),
			Effect.catch(error => report('sample', Option.some(error.message)))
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
									row =>
										options.everything ||
										Duration.isLessThan(row.step, Duration.minutes(15)) ||
										!sameBucket(row, started)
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
			yield* store.deleteExpired(current.wall).pipe(sql.withTransaction, asHistoryError)
			// Some point expires every minute, which is no news.
			return false
		})

		// The first sample doesn't wait for df: its disks arrive with the first answer.
		yield* collect
		// Registered before the collectors: their scoped fibers stop before the final commit.
		yield* Effect.addFinalizer(() => flush({everything: true}))
		// The samplers run every few seconds for the life of the app: a trace each was nine in ten of every app's traces, so their traces stay unsampled, and failures still log.
		// oxlint-disable-next-line repository/every-so-often -- One sample every five seconds on a fixed grid; its failures already show in the status, and nobody reads a trace of each.
		yield* collect.pipe(
			Effect.withSpan('Metrics.collect', {root: true, sampled: false}),
			Effect.schedule(Schedule.fixed(Duration.seconds(5))),
			Effect.forkScoped
		)
		// oxlint-disable-next-line repository/every-so-often -- It saves those samples as one turn of six, and its failures show in the same status.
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
		// Expired points go every minute.
		yield* everySoOften(
			'Metrics.prune',
			{every: '1 minute', failed: 'Expired resource history could not be deleted'},
			prune
		)

		return {
			// The disks as last read, the machine over the last day, and each of its last minutes.
			capacity: Effect.gen(function* () {
				const failed = yield* Ref.get(problems)
				const now = yield* DateTime.now
				function listed(span: Duration.Duration) {
					const step = stepOf(span)
					return Effect.zipWith(
						asHistoryError(store.listMachine({after: DateTime.subtractDuration(now, span), step})),
						Ref.get(pending),
						(stored, held) => withHeld(stored, held, step)
					)
				}
				return {
					disksRead: !HashMap.has(failed, 'disks'),
					errors: Array.map(HashMap.toEntries(failed), entry => `${entry[0]}: ${ageOf(entry[1].at, now)}`),
					ramRead: !HashMap.has(failed, 'sample'),
					...(yield* writes.withPermits(1)(
						Effect.all(
							{day: listed(Duration.days(1)), disks: Ref.get(sampler.storage), minutes: listed(Duration.hours(1))},
							{concurrency: 1}
						)
					))
				}
			}),
			// Of every app, or of the ones named: most of those a long range holds ran once, for seconds.
			read: Effect.fn('Metrics.read')(function* (
				range: Duration.Duration,
				of: {readonly apps?: readonly AppId[]} = {}
			) {
				const step = stepOf(range)
				// Nothing is saved between the two, so no point is missed or read twice.
				const [time, samples] = yield* writes.withPermits(1)(
					Effect.gen(function* () {
						const now = yield* DateTime.now
						const stored = yield* asHistoryError(
							store.listSeries({
								after: DateTime.subtractDuration(now, Duration.sum(range, step)),
								apps: Option.fromUndefinedOr(of.apps),
								step
							})
						)
						return Tuple.make(now, withHeld(stored, yield* Ref.get(pending), step))
					})
				)
				yield* Effect.annotateCurrentSpan({minutes: Duration.toMinutes(range), samples: samples.length})
				const slots = slotsOf(samples, range, time)
				const failed = yield* Ref.get(problems)
				const disks = yield* Ref.get(sampler.storage)
				return {
					...(yield* Ref.get(sampler.newest)),
					disks,
					error: pipe(
						failed,
						HashMap.toValues,
						Array.map(Struct.get('message')),
						Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
						Option.map(Array.join('; '))
					),
					slots,
					stale: !Array.some(Array.getSomes(slots), sample =>
						pipe(sample.time, DateTime.distance(time), Duration.isLessThanOrEqualTo(Duration.seconds(90)))
					),
					time
				}
			})
		}
	})
}) {
	static readonly migrations = layerMigrations('metrics_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
