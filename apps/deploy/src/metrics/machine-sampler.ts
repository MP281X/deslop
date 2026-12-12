import type {DateTime, FileSystem} from 'effect'
import {Duration, Effect, Option, Ref, Schema} from 'effect'

import {executeProcess} from '@deslop/runtime/server/process'

import {readAppCgroups} from './cgroups.ts'
import {Counters} from './contract.ts'
import type {Disk, MetricSource} from './contract.ts'
import {appShares, counters, coverageOf, linuxDisks, sample} from './sampling.ts'
import type {AppReading} from './sampling.ts'

import {DeployError} from '#machine/contract.ts'

export const machineSampler = Effect.fn('MachineSampler.machineSampler')(function* (
	fs: FileSystem.FileSystem,
	report: (source: MetricSource, problem: Option.Option<string>) => Effect.Effect<void>
) {
	const apps = readAppCgroups(fs)
	const lastApps = yield* Ref.make(Option.none<AppReading>())
	const storage = yield* Ref.make<readonly Disk[]>([])
	// A disk that never answers is killed after ten seconds and leaves the last disks read; a row df writes that isn't a disk fails only the disks.
	const refreshStorage = executeProcess(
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
	).pipe(
		Effect.flatMap(text =>
			Effect.try({
				catch: cause => DeployError.make({cause: Option.some(cause), message: 'The disk sizes are unreadable.'}),
				try: () => linuxDisks(text)
			})
		),
		Effect.tap(disks => Effect.annotateCurrentSpan('disks', disks.length)),
		Effect.flatMap(disks => Ref.set(storage, disks)),
		Effect.andThen(report('disks', Option.none())),
		Effect.withSpan('Metrics.refreshStorage', {root: true, sampled: false}),
		Effect.tapError(cause => report('disks', Option.some(cause.message))),
		Effect.ignore({log: 'Warn', message: 'The disk sizes were not read'})
	)
	return {
		// A sample reads /proc, and each app's cgroup, so the history can split memory and CPU by app; a slow or failed cgroup read only drops the apps.
		measure: Effect.fn('Metrics.sample')(function* (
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
			const current = yield* Effect.flatMap(
				Effect.try({
					catch: cause =>
						DeployError.make({cause: Option.some(cause), message: 'The machine counters are unreadable.'}),
					try: () => counters(files.stat, files.uptime, time)
				}),
				Schema.decodeEffect(Schema.toType(Counters))
			)
			const shares = yield* apps.pipe(
				Effect.timeoutOrElse({
					duration: Duration.seconds(1),
					orElse: () =>
						Effect.fail(
							DeployError.make({cause: Option.none(), message: 'Per-app metrics exceeded their sampling window.'})
						)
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
			const value = yield* Effect.try({
				catch: cause => DeployError.make({cause: Option.some(cause), message: 'The machine sample is unreadable.'}),
				try: () => sample(current, files.memory, disks, old, Option.some(files.load))
			})
			return {current, value: {...value, point: {...value.point, apps: shares, appsCoverage: coverageOf(shares)}}}
		}),
		refreshStorage,
		storage
	}
})
