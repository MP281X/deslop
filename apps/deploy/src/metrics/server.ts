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
	Predicate,
	PubSub,
	RcMap,
	Record,
	Ref,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import type {PlatformError} from 'effect/PlatformError'
import {ChildProcessSpawner} from 'effect/process'
import {Migrator, SqlClient} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {executeProcess} from '@deslop/runtime/server/process'

import {CgroupPath, Counters, HistoryQuery} from './contract.ts'
import type {AppSample, Disk, HistoryMinutes, MachineHistory, MetricSource, Sample} from './contract.ts'
import {
	SERIES,
	alignedSamples,
	appCgroup,
	appShares,
	cgroupUsage,
	counters,
	coverageOf,
	expired,
	EMPTY_HISTORY,
	historySamples,
	linuxDisks,
	resolution,
	rollup,
	sample,
	updateHistory
} from './history.ts'
import type {AppReading} from './history.ts'
import {watchJournal} from './journal.ts'
import {migrations} from './migrations.ts'
import {makeAppHistories} from './processes.ts'
import type {ProcessUpdate, ReadProcesses} from './processes.ts'
import {chartWindow, historyFrames, processTrackUsage, sameHistoryInfo} from './shared.ts'
import type {HistorySnapshot} from './shared.ts'
import {makeStore} from './storage.ts'

import {Inventory} from '#inventory/server.ts'
import {processOwner} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

const CGROUP = '/sys/fs/cgroup'

const asHistoryError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause, message: 'The resource history could not be read or written.'})
)

// An unreadable machine should report a monitoring error rather than crash the sampler.
function counted(read: () => Counters) {
	return Effect.flatMap(
		Effect.try({catch: cause => DeployError.make({cause, message: 'The machine counters are unreadable.'}), try: read}),
		Schema.decodeEffect(Schema.toType(Counters))
	)
}

function sampled<A>(read: () => A) {
	return Effect.try({
		catch: cause => DeployError.make({cause, message: 'The machine sample is unreadable.'}),
		try: read
	})
}

function sameBucket(row: Sample, time: DateTime.Utc) {
	const step = Duration.toMillis(row.step)
	return Math.floor(DateTime.toEpochMillis(row.since) / step) === Math.floor(DateTime.toEpochMillis(time) / step)
}

// Each app cgroup's memory and CPU time, which count processes that came and went between samples.
function cgroupReader(fs: FileSystem.FileSystem) {
	// The cgroups that are each one app, opened level by level through slices and user managers without entering an app; a cgroup gone mid-walk has no children.
	function walk(
		pending: readonly CgroupPath[],
		found: readonly CgroupPath[]
	): Effect.Effect<readonly CgroupPath[], PlatformError> {
		if (Array.isReadonlyArrayEmpty(pending)) return Effect.succeed(found)
		return pipe(
			pending,
			Effect.forEach(
				path =>
					pipe(
						fs.readDirectory(`${CGROUP}${path}`),
						Effect.catchTag('PlatformError', cause => {
							if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.succeed(Array.empty<string>())
							return Effect.fail(cause)
						}),
						Effect.map(names =>
							pipe(
								names,
								Array.filter(name => Option.isSome(String.match(/\.(?:slice|scope|service)$/u)(name))),
								Array.map(name => ({
									app: appCgroup(`${path}/${name}`, names),
									path: CgroupPath.make(`${path}/${name}`)
								}))
							)
						)
					),
				{concurrency: 'unbounded'}
			),
			Effect.flatMap(levels => {
				const children = Array.flatten(levels)
				return walk(
					pipe(
						children,
						Array.filter(
							child => !child.app && Option.isSome(String.match(/(?:\.slice|\/user@[0-9]+\.service)$/u)(child.path))
						),
						Array.map(child => child.path)
					),
					[
						...found,
						...pipe(
							children,
							Array.filter(child => child.app),
							Array.map(child => child.path)
						)
					]
				)
			})
		)
	}
	const appCgroups = walk([CgroupPath.make('')], [])
	// Each app cgroup's memory and CPU time, which count processes that came and went between samples.

	return Effect.gen(function* () {
		const readings = yield* Effect.forEach(
			yield* appCgroups,
			path =>
				Option.match(processOwner(path), {
					onNone: () => Effect.fail(DeployError.make({message: `The cgroup ${path} has no app owner.`})),
					onSome: Effect.fnUntraced(function* (id) {
						return yield* pipe(
							Effect.all(
								{
									cpu: fs.readFileString(`${CGROUP}${path}/cpu.stat`),
									memory: fs.readFileString(`${CGROUP}${path}/memory.stat`)
								},
								{concurrency: 'unbounded'}
							),
							Effect.catchTag('PlatformError', cause => {
								if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.undefined
								return Effect.fail(cause)
							}),
							Effect.flatMap(stats => {
								if (stats === undefined) return Effect.succeedNone
								return Option.match(cgroupUsage(stats.cpu, stats.memory), {
									onNone: () =>
										Effect.fail(DeployError.make({message: `The cgroup counters for ${path} are missing or invalid.`})),
									onSome: usage => Effect.succeedSome([path, {id, ...usage}] as const)
								})
							})
						)
					})
				}),
			{concurrency: 8}
		)
		return Record.fromEntries(Array.getSomes(readings))
	})
}

export class Metrics extends Context.Service<Metrics>()('@deslop/deploy/metrics/server/Metrics', {
	make: Effect.gen(function* () {
		const inventory = yield* Inventory
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const fs = yield* FileSystem.FileSystem
		const sql = yield* SqlClient.SqlClient
		const store = makeStore(sql)
		const apps = cgroupReader(fs)

		const processChanges = yield* PubSub.unbounded<ProcessUpdate>()
		const collectProcesses = pipe(
			Effect.gen(function* () {
				const current = yield* Effect.withSpan(inventory.appProcesses, 'Metrics.sampleProcesses')
				const rows = pipe(
					current.readings,
					Array.groupBy(reading => reading.app),
					Record.values,
					Array.map(group => ({
						app: group[0].app,
						processes: pipe(
							group,
							Array.map(reading => reading.process),
							processTrackUsage
						),
						time: current.time
					}))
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
			Effect.catch(cause =>
				Effect.andThen(
					Effect.logWarning('Process history could not be sampled', cause),
					PubSub.publish(processChanges, {error: Option.some(cause.message), rows: []})
				)
			)
		)
		const lastCounters = yield* Ref.make(Option.none<Counters>())
		const lastApps = yield* Ref.make(Option.none<AppReading>())
		const storage = yield* Ref.make<readonly Disk[]>([])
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
		// A disk that never answers is killed after ten seconds and leaves the last disks read; a row df writes that isn't a disk fails only the disks.
		const refreshStorage = pipe(
			executeProcess(
				'df',
				[
					'-B1',
					'--output=target,size,used',
					'-x',
					'tmpfs',
					'-x',
					'devtmpfs',
					'-x',
					'overlay',
					'-x',
					'squashfs',
					'-x',
					'efivarfs'
				],
				{timeout: '10 seconds'}
			),
			Effect.flatMap(text =>
				Effect.try({
					catch: cause => DeployError.make({cause, message: 'The disk sizes are unreadable.'}),
					try: () => linuxDisks(text)
				})
			),
			Effect.tap(disks => Effect.annotateCurrentSpan('disks', disks.length)),
			Effect.flatMap(disks => Ref.set(storage, disks)),
			Effect.andThen(report('disks', Option.none())),
			Effect.withSpan('Metrics.refreshStorage'),
			Effect.tapError(cause => report('disks', Option.some(cause.message))),
			Effect.ignore({log: 'Warn', message: 'The disk sizes were not read'})
		)
		// A sample reads /proc, and each app's cgroup, so the history can split memory and CPU by app; a slow or failed cgroup read only drops the apps.
		const measure = Effect.fn('Metrics.sample')(function* (
			time: DateTime.Utc,
			disks: readonly Disk[],
			old: Option.Option<Counters>
		) {
			const files = yield* Effect.all(
				{
					load: fs.readFileString('/proc/loadavg'),
					memory: fs.readFileString('/proc/meminfo'),
					stat: fs.readFileString('/proc/stat'),
					uptime: fs.readFileString('/proc/uptime')
				},
				{concurrency: 'unbounded'}
			)
			const current = yield* counted(() => counters(files.stat, files.uptime, time))
			const shares = yield* pipe(
				apps,
				Effect.timeoutOrElse({
					duration: Duration.seconds(1),
					orElse: () => Effect.fail(DeployError.make({message: 'Per-app metrics exceeded their sampling window.'}))
				}),
				Effect.flatMap(usage =>
					Ref.modify(lastApps, last => {
						const cgroups = {cgroups: usage, time, total: current.cpuTotal}
						return [appShares(cgroups, last), Option.some(cgroups)]
					})
				),
				Effect.tap(report('apps', Option.none())),
				Effect.asSome,
				Effect.catch(cause =>
					pipe(
						Effect.logWarning('Per-app metrics could not be read', cause),
						Effect.andThen(report('apps', Option.some(cause.message))),
						Effect.as(Option.none())
					)
				)
			)
			const value = yield* sampled(() => sample(current, files.memory, disks, old, Option.some(files.load)))
			return {current, value: {...value, point: {...value.point, apps: shares, appsCoverage: coverageOf(shares)}}}
		})
		const pending = yield* Ref.make<readonly Sample[]>(yield* asHistoryError(store.listBuckets(yield* DateTime.now)))
		const writes = yield* Semaphore.make(1)
		const machineChanges = yield* PubSub.unbounded<readonly Sample[]>()
		const collect = pipe(
			Effect.gen(function* () {
				const time = yield* DateTime.now
				const measurement = yield* measure(time, yield* Ref.get(storage), yield* Ref.get(lastCounters))
				yield* Ref.set(lastCounters, Option.some(measurement.current))
				yield* writes.withPermits(1)(
					Effect.uninterruptible(
						Effect.gen(function* () {
							const changed = yield* Ref.modify(pending, rows => {
								const [current, completed] = Array.partition(
									rows,
									Filter.fromPredicate(row => sameBucket(row, time))
								)
								const updated = Array.map(rollup(measurement.value.point, current), row =>
									Struct.evolve(row, {
										apps: Option.map(Array.sort(Order.mapInput(Order.String, (app: AppSample) => app.id)))
									})
								)
								return [updated, [...completed, ...updated]]
							})
							yield* Ref.set(latest, {
								disks: measurement.value.disks,
								...Option.match(measurement.value.point.cpu, {
									onNone: () => ({}),
									onSome: value => ({latestCpu: value})
								}),
								load: measurement.value.load
							})
							yield* PubSub.publish(machineChanges, changed)
						})
					)
				)
				yield* report('sample', Option.none())
			}),
			Effect.tapError(cause => Effect.logWarning('Metrics could not be sampled', cause)),
			Effect.catch(cause => report('sample', Option.some(cause.message)))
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
		yield* pipe(refreshStorage, Effect.repeat(Schedule.spaced(Duration.seconds(30))), Effect.forkScoped)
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
			const observed = yield* writes.withPermits(1)(
				Effect.gen(function* () {
					const time = yield* DateTime.now
					const committed = yield* drain
					const cold = Option.match(previous.time, {
						onNone: Function.constTrue,
						onSome: at => DateTime.isLessThan(time, at)
					})
					if (!cold) {
						return {
							state: updateHistory(
								previous,
								Array.filter(Array.flatten(committed), row => Duration.equals(row.step, step)),
								range,
								time
							),
							time
						}
					}
					const stored = yield* asHistoryError(
						store.listSeries({after: DateTime.subtractDuration(chartWindow(range, time).start, step), step})
					)
					return {
						state: updateHistory(
							EMPTY_HISTORY,
							[...stored, ...Array.filter(yield* Ref.get(pending), row => Duration.equals(row.step, step))],
							range,
							time
						),
						time
					}
				})
			)
			const latestReading = yield* Ref.get(latest)
			const newest = HashMap.reduce(observed.state.slots, Option.none<DateTime.Utc>(), (known, point) =>
				Option.some(
					pipe(
						known,
						Option.getOrElse(() => point.time),
						DateTime.max(point.time)
					)
				)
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
								previous =>
									Effect.map(
										projection(minutes, previous, PubSub.takeUpTo(subscription, Infinity)),
										next => [next.state, [next satisfies Snapshot]] as const
									)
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
