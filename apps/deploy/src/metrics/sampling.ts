import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Number,
	Option,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AppSample, Counters, CpuCounters, Disk, Point} from './contract.ts'
import type {CgroupPath} from './contract.ts'

import type {AppId} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

// One measurement, before it joins a series.
export const counters = Effect.fn('Sampling.counters')(function* (stat: string, uptime: string, time: DateTime.Utc) {
	const values = yield* Schema.decodeUnknownEffect(CpuCounters)(
		pipe(
			stat,
			String.split('\n'),
			Array.head,
			Option.getOrElse(Function.constant('')),
			String.trim,
			String.split(/\s+/u),
			Array.drop(1),
			Array.take(8)
		)
	)
	const seconds = yield* Schema.decodeEffect(Schema.FiniteFromString)(String.split(uptime, ' ')[0])
	return Counters.make({
		cpuIdle: Duration.millis((values[3] + values[4]) * 10),
		cpuTotal: Duration.millis(Number.sumAll(values) * 10),
		time,
		uptime: Duration.seconds(seconds)
	})
})

// Disks from `df -B1 --output=used,avail`, each nonempty row after its header, without the space only root may fill, as df's own percentage; a row without its two numbers fails the whole reading.
export const linuxDisks = Effect.fn('Sampling.linuxDisks')(function* (text: string) {
	return yield* Effect.forEach(
		pipe(text, String.trim, String.split('\n'), Array.drop(1), Array.filter(String.isNonEmpty)),
		Effect.fnUntraced(function* (line) {
			const fields = yield* pipe(
				line,
				String.match(/^\s*(?<used>[0-9]+)\s+(?<left>[0-9]+)\s*$/u),
				Effect.fromOption(() => DeployError.make({message: `df wrote a row without its use and what is left: ${line}`}))
			)
			const row = yield* Schema.decodeUnknownEffect(
				Schema.Struct({left: Schema.FiniteFromString, used: Schema.FiniteFromString})
			)(fields.groups)
			return Disk.make({total: row.used + row.left, used: row.used})
		}),
		{concurrency: 1}
	)
})

// A measurement from `/proc/meminfo`, in bytes, beside what each app used and the last disks read.
export const sample = Effect.fn('Sampling.sample')(function* (
	current: Counters,
	memory: string,
	read: {readonly apps: Point['apps']; readonly disks: readonly Disk[]; readonly previous: Option.Option<Counters>}
) {
	const values = yield* Schema.decodeUnknownEffect(
		Schema.Struct({'MemAvailable:': Schema.FiniteFromString, 'MemTotal:': Schema.FiniteFromString})
	)(
		pipe(
			String.trim(memory),
			String.split('\n'),
			Record.fromIterableWith(line => {
				const fields = String.split(line, /\s+/u)
				return Tuple.make(fields[0], fields[1])
			})
		)
	)
	const memoryTotal = values['MemTotal:'] * 1024
	const cpu = Option.flatMap(read.previous, old => {
		if (!Duration.isLessThan(old.uptime, current.uptime)) return Option.none<number>()
		const seconds = Duration.toSeconds(DateTime.distance(old.time, current.time))
		if (
			Duration.isLessThanOrEqualTo(current.cpuTotal, old.cpuTotal) ||
			Duration.isLessThan(current.cpuIdle, old.cpuIdle) ||
			seconds <= 0 ||
			seconds > 90
		) {
			return Option.none<number>()
		}
		return Option.some(
			Number.clamp(
				(1 -
					Duration.toMillis(Duration.subtract(current.cpuIdle, old.cpuIdle)) /
						Duration.toMillis(Duration.subtract(current.cpuTotal, old.cpuTotal))) *
					100,
				{maximum: 100, minimum: 0}
			)
		)
	})
	return Point.make({
		apps: read.apps,
		cpu,
		measured: Duration.seconds(1),
		memoryTotal,
		memoryUsed: memoryTotal - values['MemAvailable:'] * 1024,
		storageUsed: Option.liftPredicate(Number.sumAll(Array.map(read.disks, Struct.get('used'))), () =>
			Array.isReadonlyArrayNonEmpty(read.disks)
		),
		time: current.time
	})
})

function statField(text: string, name: string) {
	return pipe(
		text,
		String.match(new RegExp(`^${name} ([0-9]+)$`, 'mu')),
		Option.flatMap(match => Number.parse(match[1] ?? ''))
	)
}

// A cgroup's CPU time so far in microseconds, and the memory the machine can't reclaim from it: anonymous, shared and unreclaimable kernel memory.
export function cgroupUsage(cpuStat: string, memoryStat: string) {
	return Option.map(
		Option.all({
			anon: statField(memoryStat, 'anon'),
			kernel: statField(memoryStat, 'kernel'),
			reclaimable: statField(memoryStat, 'slab_reclaimable'),
			shmem: statField(memoryStat, 'shmem'),
			usage: statField(cpuStat, 'usage_usec')
		}),
		fields => ({
			memory: fields.anon + fields.shmem + Number.max(0, fields.kernel - fields.reclaimable),
			usage: Duration.millis(fields.usage / 1000)
		})
	)
}

export type AppReading = {
	cgroups: Record<CgroupPath, {id: AppId; memory: number; usage: Duration.Duration}>
	time: DateTime.Utc
	total: Duration.Duration
}

// Each app holding at least 1 MiB, with its CPU since the previous reading as a share of the whole machine. The total is unknown if any of its current cgroups has no comparable reading.
export function appShares(current: AppReading, previous: Option.Option<AppReading>) {
	const elapsed = Option.match(previous, {
		onNone: () => Duration.zero,
		onSome: old => Duration.subtract(current.total, old.total)
	})
	const measured =
		Duration.isGreaterThan(elapsed, Duration.zero) &&
		Option.exists(previous, old =>
			pipe(old.time, DateTime.distance(current.time), Duration.isLessThanOrEqualTo(Duration.seconds(90)))
		)
	return pipe(
		Record.toEntries(Array.groupBy(Record.toEntries(current.cgroups), entry => entry[1].id)),
		Array.filter(entry => Number.sumAll(Array.map(entry[1], cgroup => cgroup[1].memory)) >= 1024 ** 2),
		Array.map(entry => {
			const [id, cgroups] = entry
			const deltas = Array.getSomes(
				Array.map(cgroups, cgroup =>
					pipe(
						Option.flatMap(previous, old => Record.get(old.cgroups, cgroup[0])),
						Option.filter(old => measured && Duration.isGreaterThanOrEqualTo(cgroup[1].usage, old.usage)),
						Option.map(old => Duration.toMicros(Duration.subtract(cgroup[1].usage, old.usage)))
					)
				)
			)
			return AppSample.make({
				cpu: pipe(
					(Number.sumAll(deltas) / 1000 / Duration.toMillis(elapsed)) * 100,
					Number.clamp({maximum: 100, minimum: 0}),
					Option.liftPredicate(() => deltas.length === cgroups.length)
				),
				id,
				memory: Number.round(Number.sumAll(Array.map(cgroups, cgroup => cgroup[1].memory)) / 1024, 0) * 1024
			})
		})
	)
}
