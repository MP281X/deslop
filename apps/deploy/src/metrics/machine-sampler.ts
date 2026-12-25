import type {DateTime, FileSystem} from 'effect'
import {Array, Duration, Effect, Option, Ref, Schema, String, pipe} from 'effect'

import {executeProcess} from '@deslop/runtime/server/process'

import {readAppCgroups} from './cgroups.ts'
import type {Counters, Disk, MetricSource, Point} from './contract.ts'
import {appShares, counters, linuxDisks, sample} from './sampling.ts'
import type {AppReading} from './sampling.ts'

import {DeployError} from '#machine/contract.ts'

export const machineSampler = Effect.fnUntraced(function* (
	fs: FileSystem.FileSystem,
	report: (source: MetricSource, problem: Option.Option<string>) => Effect.Effect<void>
) {
	const apps = readAppCgroups(fs)
	const lastCounters = yield* Ref.make(Option.none<Counters>())
	// The newest reading, apart from range buckets, whose latest point is an average.
	const newest = yield* Ref.make<{readonly latest: Option.Option<Point>; readonly load: readonly number[]}>({
		latest: Option.none(),
		load: []
	})
	const lastApps = yield* Ref.make(Option.none<AppReading>())
	const storage = yield* Ref.make<readonly Disk[]>([])
	// A disk that never answers is killed after ten seconds and leaves the last disks read; a row df writes that isn't a disk fails only the disks.
	const refreshStorage = executeProcess(
		'df',
		[
			'-B1',
			'--output=used,avail',
			'--exclude-type=tmpfs',
			'--exclude-type=devtmpfs',
			'--exclude-type=overlay',
			'--exclude-type=squashfs',
			'--exclude-type=efivarfs'
		],
		{timeout: '10 seconds'}
	).pipe(
		Effect.flatMap(text =>
			Effect.mapError(linuxDisks(text), cause =>
				DeployError.make({cause: Option.some(cause), message: 'The disk sizes are unreadable.'})
			)
		),
		Effect.tap(disks => Effect.annotateCurrentSpan('disks', disks.length)),
		Effect.flatMap(disks => Ref.set(storage, disks)),
		Effect.andThen(report('disks', Option.none())),
		Effect.tapError(cause => report('disks', Option.some(cause.message)))
	)
	return {
		// A sample reads /proc, and each app's cgroup, so the history can split memory and CPU by app; a slow or failed cgroup read only drops the apps.
		measure: Effect.fn('Metrics.sample')(function* (time: DateTime.Utc) {
			const files = yield* Effect.all(
				{
					load: fs.readFileString('/proc/loadavg'),
					memory: fs.readFileString('/proc/meminfo'),
					stat: fs.readFileString('/proc/stat'),
					uptime: fs.readFileString('/proc/uptime')
				},
				{concurrency: 'unbounded'}
			)
			const current = yield* Effect.mapError(counters(files.stat, files.uptime, time), cause =>
				DeployError.make({cause: Option.some(cause), message: 'The machine counters are unreadable.'})
			)
			const shares = yield* apps.pipe(
				Effect.timeoutOrElse({
					duration: Duration.seconds(1),
					orElse: () => Effect.fail(DeployError.make({message: 'Per-app metrics exceeded their sampling window.'}))
				}),
				Effect.flatMap(
					Effect.fnUntraced(function* (usage) {
						const cgroups = {cgroups: usage, time, total: current.cpuTotal}
						return appShares(cgroups, yield* Ref.getAndSet(lastApps, Option.some(cgroups)))
					})
				),
				Effect.tap(report('apps', Option.none())),
				Effect.asSome,
				Effect.catch(error =>
					Effect.logWarning('Per-app metrics could not be read', error).pipe(
						Effect.andThen(report('apps', Option.some(error.message))),
						Effect.as(Option.none())
					)
				)
			)
			const disks = yield* Ref.get(storage)
			const previous = yield* Ref.getAndSet(lastCounters, Option.some(current))
			const read = yield* Effect.mapError(
				Effect.all(
					{
						load: Schema.decodeEffect(Schema.Array(Schema.FiniteFromString))(
							pipe(files.load, String.split(' '), Array.take(3))
						),
						point: sample(current, files.memory, {apps: shares, disks, previous})
					},
					{concurrency: 1}
				),
				cause => DeployError.make({cause: Option.some(cause), message: 'The machine sample is unreadable.'})
			)
			yield* Ref.set(newest, {latest: Option.some(read.point), load: read.load})
			return read.point
		}),
		newest,
		refreshStorage,
		storage
	}
})
