import {
	Array,
	DateTime,
	Duration,
	Effect,
	Equal,
	FileSystem,
	Function,
	HashMap,
	HashSet,
	Metric,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	SchemaGetter,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcessSpawner} from 'effect/process'

import {executeProcess} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId, Process, ProcessIdFromString, Timer, UnitId} from './contract.ts'
import type {AppId, ServiceScope} from './contract.ts'
import {executableLabel} from './labels.ts'
import {statFields} from './listeners.ts'
import {appUnitName, jobUnit, ownedUnits, packagedUnits, readRows, unitFailures, unitStarts} from './parse.ts'
import type {Read} from './parse.ts'

import {DeployError} from '#machine/contract.ts'

// Units reported failed, by systemd scope.
const failedUnits = Metric.gauge('deploy.units.failed', {description: 'Failed systemd units now'})

// A command that hangs is killed within its source's ten seconds; optional metadata names a shorter wait so a stall drops only itself.
export function commandRunner(spawner: ChildProcessSpawner.ChildProcessSpawner['Service']) {
	return function command(name: string, args: string[], timeout: Duration.Input = '10 seconds') {
		return executeProcess(name, args, {timeout}).pipe(
			Effect.mapError(cause =>
				DeployError.make({cause: Option.some(cause), message: `Could not run ${name}; inspect Deploy's process logs.`})
			),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
		)
	}
}

export type Command = ReturnType<typeof commandRunner>

// A row of `systemctl list-units --output=json`.
class Unit extends Schema.Class<Unit, {readonly brand: unique symbol}>('deploy/Unit')({
	active: Schema.String,
	description: Schema.String,
	sub: Schema.String,
	unit: UnitId
}) {}

// The units of these names that are owned apps.
export function appDetails(command: Command, names: readonly UnitId[]) {
	return command(
		'systemctl',
		['--user', 'show', '--all', '--property=Id,LoadState,Slice,TriggeredBy,Type', '--', ...names],
		'3 seconds'
	).pipe(
		Effect.map(ownedUnits),
		Effect.flatMap(report => {
			if (Array.every(names, name => HashSet.has(report.checked, name))) return Effect.succeed(report.owned)
			return DeployError.make({message: 'App ownership could not be read'})
		})
	)
}

export type TimerMicros = typeof TimerMicros.Type
export const TimerMicros = Schema.Finite.check(Schema.isBetween({maximum: Number.decrement(2 ** 53), minimum: 1}))

export const units = Effect.fn('Sources.units')(function* (command: Command, scope: ServiceScope) {
	const scopeFlags = scope === 'system' ? Array.empty<string>() : ['--user']
	// Each systemctl call costs a few hundred milliseconds, so the timers and units are read side by side.
	const listed = yield* Effect.all(
		{
			// Only a known next start participates in ordering; a malformed timer cannot hide a different timer's valid target.
			scheduled: command('systemctl', [...scopeFlags, 'list-timers', '--all', '--output=json', '--no-pager']).pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))),
				Effect.map(Array.filterMap(item => Schema.decodeUnknownResult(Timer)(item))),
				Effect.map(
					Array.reduce(HashMap.empty<UnitId, Option.Option<DateTime.Utc>>(), (scheduled, timer: Timer) =>
						pipe(
							timer.activates,
							Option.filter(jobUnit),
							Option.match({
								onNone: () => scheduled,
								onSome: unit =>
									HashMap.set(
										scheduled,
										unit,
										pipe(
											[
												Option.flatten(HashMap.get(scheduled, unit)),
												pipe(
													timer.next,
													Option.flatMap(Schema.decodeUnknownOption(TimerMicros)),
													Option.map(micros => DateTime.makeUnsafe(Math.floor(micros / 1000)))
												)
											],
											Array.getSomes,
											Array.match({
												onEmpty: Option.none,
												onNonEmpty: values => Option.some(Array.min(values, DateTime.Order))
											})
										)
									)
							})
						)
					)
				)
			),
			units: Effect.flatMap(
				command('systemctl', [...scopeFlags, 'list-units', '--all', '--type=service', '--output=json', '--no-pager']),
				Effect.fnUntraced(function* (text) {
					const listing = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))(text)
					return yield* Effect.fromResult(readRows(Array.map(listing, row => Schema.decodeUnknownResult(Unit)(row))))
				})
			)
		},
		{concurrency: 'unbounded'}
	)
	// A unit waiting out its restart after a crash says why it stopped, as a failed one does.
	const failed = pipe(
		listed.units.rows,
		Array.filter(row => row.active === 'failed' || row.sub === 'auto-restart'),
		Array.map(Struct.get('unit'))
	)
	yield* Metric.update(Metric.withAttributes(failedUnits, {scope}), Array.length(failed))
	const names = pipe(
		listed.units.rows,
		Array.map(Struct.get('unit')),
		Array.filter(name => scope === 'user' && appUnitName(name) && !HashMap.has(listed.scheduled, name))
	)
	const metadata = yield* Effect.all(
		{
			// A diagnostic failure doesn't make an otherwise readable service disappear.
			failures: Array.match(failed, {
				onEmpty: () => Effect.succeed(unitFailures('')),
				onNonEmpty: Effect.fnUntraced(function* (failedNames) {
					return yield* command(
						'systemctl',
						[
							...scopeFlags,
							'show',
							'-p',
							'Id,ActiveState,SubState,Result,ExecMainCode,ExecMainStatus,StateChangeTimestamp',
							'--timestamp=unix',
							'--',
							...failedNames
						],
						'3 seconds'
					).pipe(
						Effect.option,
						Effect.map(reason => unitFailures(Option.getOrElse(reason, Function.constant(''))))
					)
				})
			}),
			// Where each unit file came from and when its current run began; unread, every unit counts as the user's own and no start is known.
			files: Effect.option(
				Effect.map(
					command(
						'systemctl',
						[
							...scopeFlags,
							'show',
							'--property=Id,FragmentPath,ActiveEnterTimestamp',
							'--timestamp=unix',
							'--',
							...Array.map(listed.units.rows, Struct.get('unit'))
						],
						'3 seconds'
					),
					text => ({packaged: packagedUnits(text), starts: unitStarts(text)})
				)
			),
			owned: Array.match(names, {
				onEmpty: () => Effect.succeed(HashSet.empty<UnitId>()),
				onNonEmpty: listedNames => appDetails(command, listedNames)
			})
		},
		{concurrency: 'unbounded'}
	)
	return {
		rows: Array.map(listed.units.rows, row =>
			InventoryItem.make({
				active: row.active === 'active',
				detail: `${scope} · ${row.description}`,
				failure: Record.get(metadata.failures, row.unit),
				// A unit waiting out its restart after a crash is in trouble, not stopped: it stays listed between its runs.
				health: row.active === 'failed' || row.sub === 'auto-restart' ? ('error' as const) : ('quiet' as const),
				id: ItemId.make(`${scope}:${row.unit}`),
				kind: 'service',
				name: row.unit,
				next: Option.flatten(HashMap.get(listed.scheduled, row.unit)),
				owned: Option.liftPredicate(true, () => HashSet.has(metadata.owned, row.unit)),
				packaged: Option.map(metadata.files, files => HashSet.has(files.packaged, row.unit)),
				running:
					row.active === 'activating' ||
					row.active === 'deactivating' ||
					(row.active === 'active' && row.sub === 'running'),
				scheduled: pipe(listed.scheduled, HashMap.get(row.unit), Option.map(Function.constTrue)),
				scope: Option.some(scope),
				started: pipe(
					metadata.files,
					Option.filter(() => row.active === 'active'),
					Option.flatMap(files => Record.get(files.starts, row.unit))
				),
				state: row.active === 'active' || row.active === row.sub ? row.sub : `${row.active} · ${row.sub}`,
				url: Option.none()
			})
		),
		unreadable: listed.units.unreadable
	} satisfies Read<InventoryItem>
})

export type CpuTicks = typeof CpuTicks.Type
export const CpuTicks = Schema.Array(Schema.FiniteFromString)

export type ResidentMemoryFromKiB = typeof ResidentMemoryFromKiB.Type
export const ResidentMemoryFromKiB = pipe(
	Schema.FiniteFromString,
	Schema.decodeTo(Schema.Finite, {
		decode: SchemaGetter.transform(value => value * 1024),
		encode: SchemaGetter.transform(value => value / 1024)
	})
)

const PROCESS_INTERVAL = Duration.seconds(2)

export type ProcessReading = {
	cgroup: string
	owner: AppId
	process: Process
	// Time since boot.
	start: Duration.Duration
	ticks: Duration.Duration
}

export type ProcessMeasurement = {records: readonly ProcessReading[]; time: DateTime.Utc; total: Duration.Duration}

// The fields Deploy reads from `/proc/<pid>/status`.
class ProcessStatus extends Schema.Class<ProcessStatus, {readonly brand: unique symbol}>('deploy/ProcessStatus')({
	memory: ResidentMemoryFromKiB,
	parent: ProcessIdFromString,
	pid: ProcessIdFromString
}) {}

// The clock ticks Deploy reads from `/proc/<pid>/stat`.
class ProcessCounters extends Schema.Class<ProcessCounters, {readonly brand: unique symbol}>('deploy/ProcessCounters')({
	start: Schema.FiniteFromString,
	system: Schema.FiniteFromString,
	user: Schema.FiniteFromString
}) {}

// A process's memory is its private resident memory (RssAnon): VmRSS also counts the binary and libraries its siblings map, so many instances of one executable would add up to more than their service holds. Linux omits it for kernel threads and zombies, which own none; a missing or empty Pid or PPid fails the reading.

const processCounters = Effect.fnUntraced(function* (stat: string) {
	const fields = yield* Effect.fromOption(statFields(stat))
	const decoded = yield* Schema.decodeUnknownEffect(ProcessCounters)({
		start: fields[19],
		system: fields[12],
		user: fields[11]
	})
	return {start: Duration.millis(decoded.start * 10), ticks: Duration.millis((decoded.user + decoded.system) * 10)}
})

// Collector input permits vanished or unreadable individual processes to be skipped and optional metadata to be absent; whole-machine reads still fail.
export const processes = Effect.fn('Sources.processes')(function* (ownerOf: (cgroup: string) => Option.Option<AppId>) {
	const fs = yield* FileSystem.FileSystem
	const stat = yield* fs.readFileString('/proc/stat')
	const boot = yield* fs.readFileString('/proc/sys/kernel/random/boot_id')
	const digest = yield* Digest.Digest
	const encoder = new TextEncoder()

	const total = Duration.millis(
		Number.sumAll(
			yield* Schema.decodeEffect(CpuTicks)(
				pipe(String.trim(String.split(stat, '\n')[0]), String.split(/\s+/u), Array.drop(1), Array.take(8))
			)
		) * 10
	)

	const records = yield* pipe(
		yield* fs.readDirectory('/proc'),
		Array.filter(name => Option.isSome(String.match(name, /^[0-9]+$/u))),
		Effect.forEach(
			Effect.fnUntraced(function* (pid: string) {
				const cgroup = yield* fs.readFileString(`/proc/${pid}/cgroup`)
				const owner = yield* Effect.fromOption(ownerOf(cgroup))
				const status = yield* fs.readFileString(`/proc/${pid}/status`)
				const processStat = yield* fs.readFileString(`/proc/${pid}/stat`)
				const label = executableLabel(yield* Effect.option(fs.readLink(`/proc/${pid}/exe`)))
				const counters = yield* processCounters(processStat)
				// PID and start ticks identify an incarnation only within one boot. Keep all three out of history.
				const identity = encoder.encode(`${boot}:${pid}:${Duration.toMillis(counters.start)}`)
				const instance = String.slice(yield* digest.digestHex(Digest.sha256, identity), 0, 24)

				const values = pipe(
					String.trim(status),
					String.split('\n'),
					Array.flatMap(line => {
						const at = Option.getOrUndefined(String.indexOf(line, ':'))
						if (Predicate.isUndefined(at)) return []
						return [[String.slice(line, 0, at), String.trim(String.slice(line, Number.increment(at)))] as const]
					}),
					Record.fromEntries
				)
				// A field Linux always prints; missing or empty, it decodes as nothing and fails.
				function field(name: string) {
					return pipe(Record.get(values, name), Option.filter(String.isNonEmpty), Option.getOrUndefined)
				}
				const parsed = yield* Schema.decodeUnknownEffect(ProcessStatus)({
					memory: pipe(
						Record.get(values, 'RssAnon'),
						Option.getOrElse(Function.constant('')),
						String.split(/\s+/u),
						Array.head,
						Option.filter(String.isNonEmpty),
						Option.getOrElse(Function.constant('0'))
					),
					parent: field('PPid'),
					pid: field('Pid')
				})
				return {
					cgroup,
					owner,
					process: Process.make(
						Struct.assign(parsed, {cpu: Option.none(), instance: Option.some(instance), label, name: label.name})
					),
					...counters
				}
			}, Effect.option),
			{concurrency: 16}
		),
		Effect.map(Array.getSomes)
	)
	const time = yield* DateTime.now
	return {records, time, total}
})

export function processReadings(
	current: ProcessMeasurement,
	previous: Option.Option<{
		baseline: ProcessMeasurement
		readings: readonly {process: Process; start: ProcessReading['start']}[]
	}>
) {
	const baseline = Option.map(previous, Struct.get('baseline'))
	const elapsed = Option.match(baseline, {
		onNone: () => Duration.zero,
		onSome: old => Duration.subtract(current.total, old.total)
	})
	const known = HashMap.fromIterable(
		pipe(
			baseline,
			Option.filter(old => {
				const gap = DateTime.distance(old.time, current.time)
				return (
					Duration.isGreaterThan(elapsed, Duration.zero) &&
					Duration.isGreaterThanOrEqualTo(gap, PROCESS_INTERVAL) &&
					Duration.isLessThanOrEqualTo(gap, Duration.seconds(90))
				)
			}),
			Option.match({onNone: () => [], onSome: old => old.records}),
			Array.map(record => Tuple.make(record.process.pid, record))
		)
	)
	return {
		baseline: current,
		readings: Array.map(current.records, record => {
			const cpu = pipe(
				HashMap.get(known, record.process.pid),
				Option.filter(
					value =>
						value.cgroup === record.cgroup &&
						Equal.equals(value.start, record.start) &&
						Duration.isGreaterThanOrEqualTo(record.ticks, value.ticks)
				),
				Option.map(value =>
					Number.clamp(
						(Duration.toMillis(Duration.subtract(record.ticks, value.ticks)) / Duration.toMillis(elapsed)) * 100,
						{maximum: 100, minimum: 0}
					)
				)
			)
			const process = Process.make(Struct.assign(record.process, {cpu}))
			return {...record, process}
		})
	}
}
