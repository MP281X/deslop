import type {FileSystem} from 'effect'
import {Array, DateTime, Duration, Effect, Function, Option, Predicate, Ref, Stream, String, pipe} from 'effect'

import type {ExposeInput, Exposure} from './contract.ts'
import {mainOf, unitOf} from './policy.ts'
import type {PortsRead} from './policy.ts'

import {readSockets} from '#inventory/listeners.ts'
import {unitProperties} from '#inventory/parse.ts'
import type {Command} from '#inventory/sources.ts'

// A process can hand its socket to one outside its service, which none of what `stands` reads shows.
const TRUSTED = Duration.minutes(5)

type Answer = {readonly at: DateTime.Utc; readonly listeners: readonly string[]; readonly read: PortsRead}

// Whether an earlier answer still says who holds an app's port: nothing but the main process of its service was behind it, the port has the very sockets it had then, and that is still the only process of the service.
const stands = Effect.fnUntraced(function* (
	fs: FileSystem.FileSystem,
	app: ExposeInput | Exposure,
	known: {readonly last: Answer; readonly now: readonly string[]}
) {
	const main = Option.getOrElse(mainOf(app, known.last.read), Function.constant(0))
	const held = Array.filter(known.last.read.sockets, socket => socket.port === app.port)
	if (
		Array.isArrayEmpty(held) ||
		Array.some(held, socket => socket.processes.length !== 1 || socket.processes[0] !== main)
	) {
		return false
	}
	const port = `${pipe(app.port.toString(16), String.padStart(4, '0'), String.toUpperCase)} `
	const [before, now] = Array.map([known.last.listeners, known.now], Array.filter(String.startsWith(port)))
	// A table that names fewer listeners than `ss` did says nothing of the rest.
	if ((before ?? []).length < held.length || !Array.makeEquivalence(String.Equivalence)(before ?? [], now ?? [])) {
		return false
	}
	const cgroup = pipe(yield* fs.readFileString(`/proc/${main}/cgroup`), String.trim, String.replace(/^0::/u, ''))
	if (!String.endsWith(cgroup, `/${unitOf(app)}`)) return false
	return String.trim(yield* fs.readFileString(`/sys/fs/cgroup${cgroup}/cgroup.procs`)) === `${main}`
})

// Who holds the ports of these apps. Asking starts two programs, one of which opens every process of this account, so an answer is given again for as long as it stands for each of them, five minutes at most, and never where `fresh` asks.
export const portHolders = Effect.fnUntraced(function* (command: Command, fs: FileSystem.FileSystem) {
	const last = yield* Ref.make(Option.none<Answer>())
	// Every listener as `<port in hex> <address>:<number of its socket>`, a number no other socket gets for billions more. The kernel's tables name them before the first connection, so nothing after them is read: the kernel would walk every connection it has room for.
	const listeners = pipe(
		Stream.make('/proc/net/tcp', '/proc/net/tcp6'),
		Stream.flatMap(file =>
			fs
				.stream(file, {chunkSize: 4096})
				.pipe(
					Stream.decodeText,
					Stream.splitLines,
					Stream.drop(1),
					Stream.map(
						String.match(/^\s*\d+: (?<address>[\dA-F]+):(?<port>[\dA-F]{4}) \S+ 0A (?:\S+\s+){5}(?<socket>\d+) /u)
					),
					Stream.takeWhile(Option.isSome)
				)
		),
		Stream.runCollect,
		Effect.map(rows =>
			Array.map(
				Array.getSomes(rows),
				row => `${row.groups?.['port']} ${row.groups?.['address']}:${row.groups?.['socket']}`
			)
		)
	)
	return Effect.fnUntraced(function* (apps: readonly (ExposeInput | Exposure)[], asked: {readonly fresh: boolean}) {
		const at = yield* DateTime.now
		const now = yield* Effect.option(listeners)
		const recent = Option.filter(yield* Ref.get(last), found =>
			pipe(found.at, DateTime.distance(at), Duration.isLessThan(TRUSTED))
		)
		const known = Option.getOrUndefined(Option.all({last: recent, now}))
		if (!asked.fresh && Predicate.isNotUndefined(known)) {
			const [proofs, unproven] = yield* Effect.partition(apps, app => stands(fs, app, known), {concurrency: 8})
			// A service that cannot be read proves nothing.
			if (Array.isArrayEmpty(unproven) && Array.every(proofs, Function.identity)) return known.last.read
		}
		const read = yield* Effect.all(
			{
				sockets: readSockets(command, '10 seconds'),
				units: Effect.map(
					command('systemctl', ['--user', 'show', '--property=Id,MainPID', ...Array.map(apps, unitOf)]),
					unitProperties
				)
			},
			{concurrency: 'unbounded'}
		)
		yield* Ref.set(
			last,
			Option.map(now, found => ({at, listeners: found, read}))
		)
		return read
	})
})
