import type {Context, FileSystem} from 'effect'
import {
	Array,
	Cache,
	Duration,
	Effect,
	Exit,
	Function,
	HashMap,
	Option,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpTraceContext} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {InventoryItem, ItemId} from './contract.ts'
import type {ProcessId, ServiceScope, UnitId} from './contract.ts'
import {executableName} from './labels.ts'
import {probeSocket, readRows, socketLine, socketUnit} from './parse.ts'
import type {Command} from './sources.ts'

type Probe = (port: number, socket: string) => Effect.Effect<Option.Option<{http: boolean; ui: boolean}>>

// What each socket answered last. Only the first look at one waits for its silence: the next ones show that and ask again behind it. What a socket serves can still change, so an answer is asked again after ten minutes.
export const lastAnswers = Effect.fn('Listeners.lastAnswers')(function* <A>(
	ask: (port: number) => Effect.Effect<Option.Option<A>>
) {
	const scope = yield* Effect.scope
	const answers = yield* Cache.makeWith((key: readonly [number, string]) => ask(key[0]), {
		capacity: 1024,
		timeToLive: exit => (Exit.isSuccess(exit) && Option.isNone(exit.value) ? Duration.infinity : Duration.minutes(10))
	})
	return Effect.fnUntraced(function* (...key: readonly [port: number, socket: string]) {
		const known = yield* Cache.has(answers, key)
		const answer = yield* Cache.get(answers, key)
		if (known && Option.isNone(answer)) yield* pipe(answers, Cache.refresh(key), Effect.forkIn(scope))
		return answer
	})
})

type SocketProcess = {
	readonly cwd: Option.Option<string>
	readonly executable: Option.Option<string>
	readonly stamp: Option.Option<string>
	readonly unit: Option.Option<{scope: ServiceScope; unit: UnitId}>
}

const UNREADABLE_SOCKET_PROCESS: SocketProcess = {
	cwd: Option.none(),
	executable: Option.none(),
	stamp: Option.none(),
	unit: Option.none()
}

// The comm field can contain ')' and spaces, so fields begin after its last closing parenthesis.
export function statFields(stat: string) {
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

// The listening sockets `ss` lists.
export function readSockets(command: Command) {
	return Effect.flatMap(command('ss', ['-H', '-lntupe']), text =>
		pipe(
			text,
			String.trim,
			String.split('\n'),
			Array.filter(String.isNonEmpty),
			Array.map(line => Result.fromOption(socketLine(line), Function.constant(line))),
			readRows,
			Effect.fromResult
		)
	)
}

// Those sockets with each one's owner read from /proc.
export function makeListeners(
	command: Command,
	fs: FileSystem.FileSystem,
	http: Context.Context<HttpClient.HttpClient>
) {
	const read = Effect.fnUntraced(function* (probe: Probe) {
		const sockets = yield* readSockets(command)
		const metadata = yield* pipe(
			sockets.rows,
			Array.flatMap(Struct.get('processes')),
			Array.dedupeWith((left, right) => left.pid === right.pid),
			Effect.forEach(
				process =>
					Effect.gen(function* () {
						const start = yield* socketStart(fs, process.pid)
						const cgroup = yield* fs.readFileString(`/proc/${process.pid}/cgroup`)
						const cwd = yield* String.startsWith(process.name, 'node')
							? Effect.option(fs.readLink(`/proc/${process.pid}/cwd`))
							: Effect.succeedNone
						const unit = socketUnit(cgroup)
						const executable = yield* Effect.option(fs.readLink(`/proc/${process.pid}/exe`))
						if (!String.startsWith(cgroup, '0::') || start !== (yield* socketStart(fs, process.pid))) {
							return UNREADABLE_SOCKET_PROCESS
						}
						return {cwd, executable, stamp: Option.some(`${process.pid}:${start}`), unit}
					}).pipe(
						Effect.option,
						Effect.map(found =>
							Tuple.make(process.pid, Option.getOrElse(found, Function.constant(UNREADABLE_SOCKET_PROCESS)))
						)
					),
				{concurrency: 8}
			),
			Effect.map(HashMap.fromIterable)
		)
		// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The probe returns None for an unreadable listener. The inventory still needs an entry for every socket.
		const rows = yield* Effect.forEach(
			sockets.rows,
			Effect.fnUntraced(function* (socket) {
				const origins = Array.map(socket.processes, process =>
					pipe(metadata, HashMap.get(process.pid), Option.getOrElse(Function.constant(UNREADABLE_SOCKET_PROCESS)))
				)
				const origin = pipe(origins, Array.head, Option.getOrElse(Function.constant(UNREADABLE_SOCKET_PROCESS)))
				const process = pipe(
					origin.cwd,
					Option.flatMap(String.match(/\/apps\/(?<app>[^/]+)(?:\/|$)/u)),
					Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['app'])),
					Option.orElse(() => {
						if (Option.isNone(origin.executable)) return Option.none()
						return Option.some(executableName(origin.executable))
					})
				)
				// A program can inherit its socket from the one before it, so who holds it counts too.
				const response = yield* probeSocket(socket, Option.getOrElse(process, Function.constant('')))
					? probe(
							socket.port,
							pipe(
								origins,
								Array.map(Struct.get('stamp')),
								Array.getSomes,
								Array.prepend(socket.cookie),
								Array.join(' ')
							)
						)
					: Effect.succeedNone
				return InventoryItem.make({
					address: Option.some(socket.address),
					detail: `${socket.address} · ${Option.getOrElse(process, Function.constant('process unavailable'))}`,
					http: Option.some(Option.exists(response, Struct.get('http'))),
					id: ItemId.make(`port:${socket.protocol}:${socket.address}`),
					kind: 'port',
					name: socket.address,
					port: Option.some(socket.port),
					process,
					protocol: Option.some(socket.protocol),
					scope: Option.map(origin.unit, Struct.get('scope')),
					state: socket.state,
					ui: Option.some(Option.exists(response, Struct.get('ui'))),
					unit: Option.map(origin.unit, Struct.get('unit')),
					url: Option.none()
				})
			}),
			{concurrency: 8}
		)
		return {rows, unreadable: sockets.unreadable}
	})
	// Whether a listener answers HTTP and serves a page. A refused or timed-out HEAD is a negative protocol probe, not a replacement for a required collector read.
	return Effect.map(
		lastAnswers(port =>
			Effect.useSpan('Deploy.probe', {root: true, sampled: false}, span =>
				fetchDecoded(
					HttpClientRequest.head(`http://127.0.0.1:${port}/`, {headers: HttpTraceContext.toHeaders(span)}),
					value =>
						Effect.succeed({
							http: true,
							ui:
								value.status >= 200 &&
								value.status < 400 &&
								String.includes(value.headers['content-type'] ?? '', 'text/html')
						}),
					Duration.millis(700)
				).pipe(
					Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
					Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
					Effect.provideContext(http),
					Effect.option
				)
			)
		),
		read
	)
}
