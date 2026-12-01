import {
	Array,
	Boolean,
	Cache,
	DateTime,
	Duration,
	Effect,
	Equal,
	Exit,
	FileSystem,
	Filter,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Record,
	Schema,
	SchemaGetter,
	String,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpTraceContext} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {executeProcess} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId, Process, ProcessIdFromString, Timer, UnitId} from './contract.ts'
import type {AppId, ProcessId, ServiceScope} from './contract.ts'
import {executableLabel} from './labels.ts'
import {appUnitName, jobUnit, ownedUnits, probeSocket, socketLine, socketUnit, unitFailures} from './parse.ts'

import {DeployError} from '#machine/contract.ts'

// A command that hangs is killed within its source's ten seconds; optional metadata names a shorter wait so a stall drops only itself.
export function commandRunner(spawner: ChildProcessSpawner.ChildProcessSpawner['Service']) {
	return function command(name: string, args: string[], timeout: Duration.Input = '10 seconds') {
		return pipe(
			executeProcess(name, args, {timeout}),
			Effect.mapError(cause =>
				DeployError.make({cause, message: `Could not run ${name}; inspect Deploy's process logs.`})
			),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
		)
	}
}

export type Command = ReturnType<typeof commandRunner>

type Unit = typeof Unit.Type
const Unit = Schema.Struct({active: Schema.String, description: Schema.String, sub: Schema.String, unit: UnitId})

// The units of these names that are owned apps.
export function appDetails(command: Command, names: readonly UnitId[]) {
	return pipe(
		command(
			'systemctl',
			['--user', 'show', '--all', '--property=Id,LoadState,Slice,TriggeredBy,Type', '--', ...names],
			'3 seconds'
		),
		Effect.map(ownedUnits),
		Effect.flatMap(report => {
			if (Array.every(names, name => HashSet.has(report.checked, name))) return Effect.succeed(report.owned)
			return DeployError.make({message: 'App ownership could not be read'})
		})
	)
}

type TimerMicros = typeof TimerMicros.Type
const TimerMicros = Schema.Finite.check(Schema.isBetween({maximum: 2 ** 53 - 1, minimum: 1}))

function managerFlags(scope: ServiceScope) {
	if (scope === 'system') return []
	return ['--user']
}

// Both inventory and Run now use the same manager's timer evidence. Only a known next start participates in ordering.
export function scheduledUnits(command: Command, scope: ServiceScope) {
	return pipe(
		command('systemctl', [...managerFlags(scope), 'list-timers', '--all', '--output=json', '--no-pager']),
		Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))),
		// A malformed timer cannot authorize a job or hide a different timer's valid target.
		Effect.map(rows =>
			pipe(
				rows,
				Array.map(item => Schema.decodeUnknownOption(Timer)(item)),
				Array.getSomes
			)
		),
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
										Option.map(Schema.decodeUnknownOption(TimerMicros)(timer.next), micros =>
											DateTime.makeUnsafe(Math.floor(micros / 1000))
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
	)
}

export const units = Effect.fnUntraced(function* (command: Command, system: boolean) {
	const scope = Boolean.match(system, {
		onFalse: Function.constant('user' as const),
		onTrue: Function.constant('system' as const)
	})
	const scopeFlags = managerFlags(scope)
	// Each systemctl call costs a few hundred milliseconds, so the timers and units are read side by side.
	const listed = yield* Effect.all(
		{
			rows: Effect.flatMap(
				command('systemctl', [...scopeFlags, 'list-units', '--all', '--type=service', '--output=json', '--no-pager']),
				Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Unit)))
			),
			scheduled: scheduledUnits(command, scope)
		},
		{concurrency: 'unbounded'}
	)
	const failed = pipe(
		listed.rows,
		Array.filter(row => row.active === 'failed'),
		Array.map(row => row.unit)
	)
	const names = pipe(
		listed.rows,
		Array.map(row => row.unit),
		Array.filter(name => !system && appUnitName(name) && !HashMap.has(listed.scheduled, name))
	)
	const metadata = yield* Effect.all(
		{
			// A diagnostic failure doesn't make an otherwise readable service disappear.
			failures: Array.match(failed, {
				onEmpty: () => Effect.succeed(unitFailures('')),
				onNonEmpty: Effect.fnUntraced(function* (failedUnits) {
					return yield* pipe(
						command(
							'systemctl',
							[
								...scopeFlags,
								'show',
								'-p',
								'Id,ActiveState,Result,ExecMainCode,ExecMainStatus,StateChangeTimestamp',
								'--timestamp=unix',
								'--',
								...failedUnits
							],
							'3 seconds'
						),
						Effect.option,
						Effect.map(reason => unitFailures(Option.getOrElse(reason, Function.constant(''))))
					)
				})
			}),
			owned: Array.match(names, {
				onEmpty: () => Effect.succeed(HashSet.empty<UnitId>()),
				onNonEmpty: listedNames => appDetails(command, listedNames)
			})
		},
		{concurrency: 'unbounded'}
	)
	return Array.map(listed.rows, row =>
		InventoryItem.make({
			active: row.active === 'active',
			detail: `${scope} · ${row.description}`,
			failure: Record.get(metadata.failures, row.unit),
			health: Boolean.match(row.active === 'failed', {
				onFalse: Function.constant('quiet' as const),
				onTrue: Function.constant('error' as const)
			}),
			id: ItemId.make(`${scope}:${row.unit}`),
			kind: 'service',
			name: row.unit,
			next: Option.flatten(HashMap.get(listed.scheduled, row.unit)),
			owned: Option.liftPredicate(true, () => HashSet.has(metadata.owned, row.unit)),
			running:
				row.active === 'activating' ||
				row.active === 'deactivating' ||
				(row.active === 'active' && row.sub === 'running'),
			scheduled: pipe(listed.scheduled, HashMap.get(row.unit), Option.map(Function.constTrue)),
			scope: Option.some(scope),
			state: Boolean.match(row.active === 'active', {
				onFalse: () => `${row.active} · ${row.sub}`,
				onTrue: () => row.sub
			}),
			url: Option.none()
		})
	)
})

type Probe = (port: number, identity: string) => Effect.Effect<Option.Option<{http: boolean; ui: boolean}>>

// Whether a listener answers HTTP and serves a page.
const makeProbe = Effect.fnUntraced(function* (http: HttpClient.HttpClient) {
	// A refused or timed-out HEAD is a negative protocol probe, not a replacement for a required collector read.
	function head(port: number) {
		return Effect.useSpan('Deploy.probe', {root: true, sampled: false}, span =>
			pipe(
				http.head(`http://127.0.0.1:${port}/`, {headers: HttpTraceContext.toHeaders(span)}),
				Effect.map(value => ({
					http: true,
					ui:
						value.status >= 200 &&
						value.status < 400 &&
						String.includes('text/html')(value.headers['content-type'] ?? '')
				})),
				Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
				Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
				Effect.timeout(Duration.millis(700)),
				Effect.option
			)
		)
	}
	// A process that keeps its PID can still change what it serves, so an answer is asked again after ten minutes.
	const probes = yield* Cache.makeWith((key: readonly [number, string]) => head(key[0]), {
		capacity: 1024,
		timeToLive: exit =>
			Boolean.match(Exit.isSuccess(exit) && Option.isSome(exit.value), {
				onFalse: () => Duration.seconds(5),
				onTrue: () => Duration.minutes(10)
			})
	})
	return function probe(port: number, identity: string) {
		// Without a readable start time a reused PID cannot be distinguished, so do not cache it.
		if (identity === '') return head(port)
		return Cache.get(probes, [port, identity])
	}
})

export type ReadSocket = {
	readonly identities: readonly Option.Option<{owner: string; stamp: string}>[]
	readonly item: InventoryItem
}
type SocketProcess = {
	readonly cwd: Option.Option<string>
	readonly executable: Option.Option<string>
	readonly identity: Option.Option<{owner: string; stamp: string}>
	readonly unit: Option.Option<{scope: ServiceScope; unit: UnitId}>
}

const UNREADABLE_SOCKET_PROCESS: SocketProcess = {
	cwd: Option.none(),
	executable: Option.none(),
	identity: Option.none(),
	unit: Option.none()
}

// The comm field can contain ')' and spaces, so fields begin after its last closing parenthesis.
function statFields(stat: string) {
	return pipe(
		stat,
		String.lastIndexOf(')'),
		Option.map(at => pipe(stat, String.slice(at + 2), String.split(/\s+/u)))
	)
}

function socketStart(fs: FileSystem.FileSystem, pid: ProcessId) {
	return Effect.flatMap(fs.readFileString(`/proc/${pid}/stat`), stat =>
		pipe(stat, statFields, Option.flatMap(Array.get(19)), Effect.fromOption)
	)
}

function listenerProcesses(
	fs: FileSystem.FileSystem,
	uid: number,
	sockets: readonly Option.Option.Value<ReturnType<typeof socketLine>>[]
) {
	return pipe(
		sockets,
		Array.flatMap(socket => socket.processes),
		Array.dedupeWith((left, right) => left.pid === right.pid),
		Effect.forEach(
			process =>
				pipe(
					Effect.gen(function* () {
						const start = yield* socketStart(fs, process.pid)
						const cgroup = yield* fs.readFileString(`/proc/${process.pid}/cgroup`)
						const cwd = yield* Boolean.match(String.startsWith('node')(process.name), {
							onFalse: () => Effect.succeedNone,
							onTrue: () => Effect.option(fs.readLink(`/proc/${process.pid}/cwd`))
						})
						const unit = socketUnit(cgroup)
						const executable = yield* Effect.option(fs.readLink(`/proc/${process.pid}/exe`))
						if (!String.startsWith('0::')(cgroup) || start !== (yield* socketStart(fs, process.pid))) {
							return UNREADABLE_SOCKET_PROCESS
						}
						const stamp = `${process.pid}:${start}`
						const identity = Option.match(unit, {
							onNone: () => Option.map(executable, path => `process:${path}:${stamp}`),
							onSome: owned => {
								if (owned.scope === 'user' && !String.includes(`/user@${uid}.service/`)(cgroup)) return Option.none()
								return Option.some(`${owned.scope}:${owned.unit}`)
							}
						})
						return {cwd, executable, identity: Option.map(identity, owner => ({owner, stamp})), unit}
					}),
					Effect.option,
					Effect.map(read => [process.pid, Option.getOrElse(read, () => UNREADABLE_SOCKET_PROCESS)] as const)
				),
			{concurrency: 8}
		),
		Effect.map(HashMap.fromIterable)
	)
}

function socketName(origin: SocketProcess) {
	return pipe(
		origin.cwd,
		Option.flatMap(String.match(/\/apps\/([^/]+)(?:\/|$)/u)),
		Option.flatMap(match => Array.get(match, 1)),
		Option.orElse(() => Option.map(origin.executable, path => executableLabel(Option.some(path)).name))
	)
}

function socketItem(
	socket: Option.Option.Value<ReturnType<typeof socketLine>>,
	process: Option.Option<string>,
	origin: SocketProcess,
	response: Option.Option<{http: boolean; ui: boolean}>
) {
	return InventoryItem.make({
		address: Option.some(socket.address),
		detail: `${socket.address} · ${Option.getOrElse(process, Function.constant('process unavailable'))}`,
		http: Option.some(Option.exists(response, value => value.http)),
		id: ItemId.make(`port:${socket.protocol}:${socket.address}`),
		kind: 'port',
		name: socket.address,
		port: Option.some(socket.port),
		process,
		protocol: Option.some(socket.protocol),
		scope: Option.map(origin.unit, found => found.scope),
		state: socket.state,
		ui: Option.some(Option.exists(response, value => value.ui)),
		unit: Option.map(origin.unit, found => found.unit),
		url: Option.none()
	})
}

function portItems(
	sockets: readonly Option.Option.Value<ReturnType<typeof socketLine>>[],
	probe: Probe,
	fs: FileSystem.FileSystem,
	uid: number
) {
	return Effect.gen(function* () {
		const metadata = yield* listenerProcesses(fs, uid, sockets)
		return yield* Effect.forEach(
			sockets,
			Effect.fnUntraced(function* (socket) {
				const origins = Array.map(socket.processes, process =>
					pipe(
						metadata,
						HashMap.get(process.pid),
						Option.getOrElse(() => UNREADABLE_SOCKET_PROCESS)
					)
				)
				const origin = pipe(
					origins,
					Array.head,
					Option.getOrElse(() => UNREADABLE_SOCKET_PROCESS)
				)
				const process = socketName(origin)
				const response = yield* Boolean.match(probeSocket(socket, Option.getOrElse(process, Function.constant(''))), {
					onFalse: () => Effect.succeedNone,
					onTrue: () =>
						probe(
							socket.port,
							Option.match(origin.identity, {onNone: Function.constant(''), onSome: value => value.stamp})
						)
				})
				return {
					identities: Array.map(origins, entry => entry.identity),
					item: socketItem(socket, process, origin, response)
				} satisfies ReadSocket
			}),
			{concurrency: 8}
		)
	})
}

// The listening sockets `ss` lists, with each one's owner read from /proc.
export function makeListeners(command: Command, fs: FileSystem.FileSystem, http: HttpClient.HttpClient, uid: number) {
	function read(probe: Probe) {
		return pipe(
			command('ss', ['-H', '-lntup']),
			Effect.flatMap(text =>
				pipe(
					text,
					String.trim,
					String.split('\n'),
					Array.filter(String.isNonEmpty),
					Effect.forEach(
						line =>
							pipe(
								socketLine(line),
								Effect.fromOption,
								Effect.mapError(() => DeployError.make({message: 'Could not read the listening sockets'}))
							),
						{concurrency: 1}
					)
				)
			),
			Effect.flatMap(sockets => portItems(sockets, probe, fs, uid))
		)
	}
	return Effect.map(makeProbe(http), probe => ({
		withProbes: Effect.map(read(probe), rows => Array.map(rows, row => row.item)),
		withoutProbes: read(() => Effect.succeedNone)
	}))
}

type CpuTicks = typeof CpuTicks.Type
const CpuTicks = Schema.Array(Schema.FiniteFromString)

type ResidentMemoryFromKiB = typeof ResidentMemoryFromKiB.Type
const ResidentMemoryFromKiB = pipe(
	Schema.FiniteFromString,
	Schema.decodeTo(Schema.Finite, {
		decode: SchemaGetter.transform(value => value * 1024),
		encode: SchemaGetter.transform(value => value / 1024)
	})
)

const PROCESS_INTERVAL = Duration.seconds(2)

export type ProcessReading = {
	owner: Option.Option<AppId>
	process: Process
	// Time since boot.
	start: Duration.Duration
	ticks: Duration.Duration
}

export type ProcessMeasurement = {records: readonly ProcessReading[]; time: DateTime.Utc; total: Duration.Duration}

type ProcessStatus = typeof ProcessStatus.Type
const ProcessStatus = Schema.Struct({
	memory: ResidentMemoryFromKiB,
	parent: ProcessIdFromString,
	pid: ProcessIdFromString
})

type ProcessCounters = typeof ProcessCounters.Type
const ProcessCounters = Schema.Struct({
	start: Schema.FiniteFromString,
	system: Schema.FiniteFromString,
	user: Schema.FiniteFromString
})

// Linux omits VmRSS for kernel threads and zombies, which own no resident userspace memory; a missing or empty Pid or PPid fails the reading.
function processStatus(status: string) {
	const values = pipe(
		String.trim(status),
		String.split('\n'),
		Array.filterMap(
			Filter.fromPredicateOption(line =>
				Option.map(
					String.indexOf(':')(line),
					at => [String.slice(0, at)(line), String.trim(String.slice(at + 1)(line))] as const
				)
			)
		),
		Record.fromEntries
	)
	// A field Linux always prints; missing or empty, it decodes as nothing and fails.
	function field(name: string) {
		return pipe(Record.get(values, name), Option.filter(String.isNonEmpty), Option.getOrUndefined)
	}
	return Schema.decodeUnknownEffect(ProcessStatus)({
		memory: String.split(values['VmRSS'] ?? '', /\s+/u)[0] || '0',
		parent: field('PPid'),
		pid: field('Pid')
	})
}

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
export const processes = Effect.fnUntraced(function* (ownerOf: (cgroup: string) => Option.Option<AppId>) {
	const fs = yield* FileSystem.FileSystem
	const stat = yield* fs.readFileString('/proc/stat')
	const counts = yield* Schema.decodeEffect(CpuTicks)(
		pipe(String.trim(String.split(stat, '\n')[0]), String.split(/\s+/u), Array.drop(1), Array.take(8))
	)
	const total = Duration.millis(Number.sumAll(counts) * 10)
	const records = yield* pipe(
		yield* fs.readDirectory('/proc'),
		Array.filter(name => Option.isSome(String.match(/^[0-9]+$/u)(name))),
		Effect.forEach(
			pid =>
				Effect.option(
					Effect.gen(function* () {
						const owner = yield* Effect.fromOption(ownerOf(yield* fs.readFileString(`/proc/${pid}/cgroup`)))
						const status = yield* fs.readFileString(`/proc/${pid}/status`)
						const processStat = yield* fs.readFileString(`/proc/${pid}/stat`)
						const label = executableLabel(yield* Effect.option(fs.readLink(`/proc/${pid}/exe`)))
						const counters = yield* processCounters(processStat)
						const parsed = yield* processStatus(status)
						return {
							owner: Option.some(owner),
							process: Process.make({...parsed, cpu: Option.none(), label, name: label.name}),
							...counters
						}
					})
				),
			{concurrency: 16}
		),
		Effect.map(Array.getSomes)
	)
	return {records, time: yield* DateTime.now, total}
})

function processUsage(current: ProcessMeasurement, previous: Option.Option<ProcessMeasurement>) {
	const known = HashMap.fromIterable(
		pipe(
			previous,
			Option.match({onNone: () => [], onSome: old => old.records}),
			Array.map(record => [record.process.pid, record] as const)
		)
	)
	return Array.map(current.records, record => {
		const elapsed = Option.match(previous, {
			onNone: () => Duration.zero,
			onSome: old => Duration.subtract(current.total, old.total)
		})
		const process: Process = {
			...record.process,
			cpu: pipe(
				HashMap.get(known, record.process.pid),
				Option.filter(
					value =>
						Equal.equals(value.start, record.start) &&
						Duration.isGreaterThan(elapsed, Duration.zero) &&
						Duration.isGreaterThanOrEqualTo(record.ticks, value.ticks) &&
						Option.exists(
							previous,
							old =>
								pipe(old.time, DateTime.distance(current.time), Duration.isGreaterThanOrEqualTo(PROCESS_INTERVAL)) &&
								pipe(old.time, DateTime.distance(current.time), Duration.isLessThanOrEqualTo(Duration.seconds(90)))
						)
				),
				Option.map(value =>
					Number.clamp(
						(Duration.toMillis(Duration.subtract(record.ticks, value.ticks)) / Duration.toMillis(elapsed)) * 100,
						{maximum: 100, minimum: 0}
					)
				)
			)
		}
		return {...record, process}
	})
}

export function processReadings(
	current: ProcessMeasurement,
	previous: Option.Option<{
		baseline: ProcessMeasurement
		readings: readonly {start: ProcessReading['start']; process: Process}[]
	}>
) {
	return {
		baseline: current,
		readings: processUsage(
			current,
			Option.map(previous, cached => cached.baseline)
		)
	}
}
