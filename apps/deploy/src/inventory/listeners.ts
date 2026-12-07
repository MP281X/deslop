import type {FileSystem} from 'effect'
import {Array, Boolean, Cache, Duration, Effect, Exit, Function, HashMap, Option, String, pipe} from 'effect'

import {FetchHttpClient, HttpClient, HttpTraceContext} from 'effect/http'

import {InventoryItem, ItemId} from './contract.ts'
import type {ProcessId, ServiceScope, UnitId} from './contract.ts'
import {executableLabel} from './labels.ts'
import {probeSocket, socketLine, socketUnit} from './parse.ts'
import type {Command} from './sources.ts'

import {publicHost} from '#exposures/policy.ts'
import {DeployError} from '#machine/contract.ts'
import {readRuntime} from '#proxies/server.ts'

type Probe = (
	port: number,
	identity: string
) => Effect.Effect<Option.Option<{http: boolean; publicHost: Option.Option<string>; ui: boolean}>>

// Whether a listener answers HTTP and serves a page, and where Public would serve it.
const makeProbe = Effect.fnUntraced(function* (http: HttpClient.HttpClient) {
	// A refused or timed-out HEAD is a negative protocol probe, not a replacement for a required collector read.
	function head(port: number) {
		return Effect.flatMap(
			Effect.useSpan('Deploy.probe', {root: true, sampled: false}, span =>
				pipe(
					http.head(`http://127.0.0.1:${port}/`, {headers: HttpTraceContext.toHeaders(span)}),
					Effect.map(value => ({
						http: true,
						ui:
							value.status >= 200 &&
							value.status < 400 &&
							String.includes(value.headers['content-type'] ?? '', 'text/html')
					})),
					Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
					Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
					Effect.timeout(Duration.millis(700)),
					Effect.option
				)
			),
			Option.match({
				onNone: () => Effect.succeedNone,
				onSome: answer =>
					Effect.map(Effect.option(readRuntime(http, port)), runtime =>
						Option.some({...answer, publicHost: Option.flatMap(Option.flatten(runtime), publicHost)})
					)
			})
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

// The listening sockets `ss` lists, with each one's owner read from /proc.
export function makeListeners(command: Command, fs: FileSystem.FileSystem, http: HttpClient.HttpClient, uid: number) {
	function read(probe: Probe) {
		return Effect.gen(function* () {
			const sockets = yield* pipe(
				yield* command('ss', ['-H', '-lntup']),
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
			const metadata = yield* pipe(
				sockets,
				Array.flatMap(socket => socket.processes),
				Array.dedupeWith((left, right) => left.pid === right.pid),
				Effect.forEach(
					process =>
						pipe(
							Effect.gen(function* () {
								const start = yield* socketStart(fs, process.pid)
								const cgroup = yield* fs.readFileString(`/proc/${process.pid}/cgroup`)
								const cwd = yield* pipe(
									process.name,
									String.startsWith('node'),
									Boolean.match({
										onFalse: () => Effect.succeedNone,
										onTrue: () => Effect.option(fs.readLink(`/proc/${process.pid}/cwd`))
									})
								)
								const unit = socketUnit(cgroup)
								const executable = yield* Effect.option(fs.readLink(`/proc/${process.pid}/exe`))
								if (!String.startsWith(cgroup, '0::') || start !== (yield* socketStart(fs, process.pid))) {
									return UNREADABLE_SOCKET_PROCESS
								}
								const stamp = `${process.pid}:${start}`

								const owned = Option.getOrUndefined(unit)
								if (owned === undefined) {
									const path = Option.getOrUndefined(executable)
									if (path === undefined) return {cwd, executable, identity: Option.none(), unit}
									return {cwd, executable, identity: Option.some({owner: `process:${path}:${stamp}`, stamp}), unit}
								}
								if (owned.scope === 'user' && !String.includes(cgroup, `/user@${uid}.service/`)) {
									return {cwd, executable, identity: Option.none(), unit}
								}
								return {cwd, executable, identity: Option.some({owner: `${owned.scope}:${owned.unit}`, stamp}), unit}
							}),
							Effect.option,
							Effect.map(
								found => [process.pid, Option.getOrElse(found, Function.constant(UNREADABLE_SOCKET_PROCESS))] as const
							)
						),
					{concurrency: 8}
				),
				Effect.map(HashMap.fromIterable)
			)
			return yield* Effect.forEach(
				sockets,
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
							return Option.some(executableLabel(origin.executable).name)
						})
					)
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
						item: InventoryItem.make({
							address: Option.some(socket.address),
							detail: `${socket.address} · ${Option.getOrElse(process, Function.constant('process unavailable'))}`,
							http: Option.some(Option.exists(response, value => value.http)),
							id: ItemId.make(`port:${socket.protocol}:${socket.address}`),
							kind: 'port',
							name: socket.address,
							port: Option.some(socket.port),
							process,
							protocol: Option.some(socket.protocol),
							publicHost: Option.flatMap(response, value => value.publicHost),
							scope: Option.map(origin.unit, found => found.scope),
							state: socket.state,
							ui: Option.some(Option.exists(response, value => value.ui)),
							unit: Option.map(origin.unit, found => found.unit),
							url: Option.none()
						})
					} satisfies ReadSocket
				}),
				{concurrency: 8}
			)
		})
	}
	return Effect.map(makeProbe(http), probe => ({
		withProbes: Effect.map(read(probe), rows => Array.map(rows, row => row.item)),
		withoutProbes: read(() => Effect.succeedNone)
	}))
}
