import {
	Array,
	Effect,
	Function,
	HashMap,
	MutableRef,
	Option,
	Record,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Tuple,
	pipe
} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'

import {isDropped} from '@deslop/runtime/client/live-stream'
import {SnapshotError} from '@deslop/runtime/client/snapshot'

import {DocumentId, FlightsError} from '#flights/contract.ts'
import type {BookingDocument, DocumentMime} from '#flights/contract.ts'

const EXTENSIONS = {
	'application/pdf': 'pdf',
	'application/vnd.apple.pkpass': 'pkpass',
	'image/jpeg': 'jpg'
} satisfies Record.ReadonlyRecord<DocumentMime, string>
const TICKET_FAILED = 'The ticket could not be kept on this iPhone.'

// Wait for a dropped connection only for the sign-in that asked. Disk failures, missing tickets
// and refusals need action. The live board starts another sync when a longer outage ends.
export function resumeTicketRead(active: () => boolean) {
	return <E>(read: Effect.Effect<BookingDocument, E>) =>
		Effect.retry(read, {
			schedule: Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('10 seconds')]),
			times: 16,
			while: error => isDropped(error) && active()
		})
}

// The folder the tickets live in, by file name; every call may throw.
export type TicketDisk = {
	readonly clear: () => void
	readonly list: () => readonly string[]
	readonly remove: (name: string) => void
	readonly rename: (from: string, to: string) => void
	// The size on disk, none when the file is missing. A stat, so launch never reads a ticket.
	readonly size: (name: string) => Option.Option<number>
	readonly uri: (name: string) => string
	readonly write: (name: string, bytes: Uint8Array) => void
}

// The ticket a whole file names; a cut-off write still carries `.partial`.
function idOf(name: string) {
	const [id, ...extension] = String.split(name, '.')
	if (!Array.contains(Record.values(EXTENSIONS), Array.join(extension, '.'))) return Option.none()
	return Schema.decodeOption(DocumentId)(id)
}

function failed(cause: unknown) {
	return FlightsError.make({cause: Option.some(cause), message: TICKET_FAILED})
}

// The tickets kept whole on the iPhone, each written under a temporary name, checked and only then named. Built without running anything, so a sign-out can clear it before the app's layers are up.
export function makeTickets(disk: TicketDisk) {
	const registry = AtomRegistry.make()
	const keptAtom = Atom.keepAlive(Atom.make(HashMap.empty<DocumentId, string>()))
	// A sign-out moves to the next epoch; a ticket read under an earlier one is never written.
	const epoch = MutableRef.make(0)
	const lock = Semaphore.makeUnsafe(1)
	// Whether a sign-out could not empty the folder: what it left is nobody's, so it goes before the folder is read or written again.
	const leftover = MutableRef.make(false)
	const empty = Effect.try({
		catch: failed,
		try: () => {
			MutableRef.set(leftover, true)
			disk.clear()
			MutableRef.set(leftover, false)
		}
	})
	const settled = Effect.suspend(() => (MutableRef.get(leftover) ? empty : Effect.void))
	function change(next: (entries: HashMap.HashMap<DocumentId, string>) => HashMap.HashMap<DocumentId, string>) {
		return Effect.sync(() => registry.update(keptAtom, next))
	}

	function isWhole(name: string) {
		return Option.exists(disk.size(name), size => size > 0)
	}

	// One look at the folder by name and size alone, never a ticket's bytes. It changes nothing, and one that throws says nothing about what is there.
	const look = Effect.andThen(
		settled,
		Effect.try({
			catch: failed,
			try: () => {
				const names = disk.list()
				return {
					found: HashMap.fromIterable(
						Array.flatMap(names, name =>
							pipe(
								idOf(name),
								Option.filter(() => isWhole(name)),
								Option.map(id => Tuple.make(id, name)),
								Option.toArray
							)
						)
					),
					names
				}
			}
		})
	)

	// Written under a temporary name and named only once its size is checked, so a cut-off ticket is never opened.
	const store = Effect.fnUntraced(function* (at: number, id: DocumentId, document: BookingDocument) {
		if (at !== MutableRef.get(epoch)) return yield* failed('signed out')
		yield* settled
		const name = `${id}.${EXTENSIONS[document.mime]}`
		const partial = `${name}.partial`
		const written = yield* Effect.try({
			catch: failed,
			try: () => {
				disk.write(partial, document.data)
				return disk.size(partial)
			}
		})
		if (!Option.contains(written, document.data.length)) {
			yield* Effect.try({catch: failed, try: () => disk.remove(partial)})
			return yield* failed(`wrote ${Option.getOrElse(written, Function.constant(0))} of ${document.data.length} bytes`)
		}
		yield* Effect.try({
			catch: failed,
			try: () => {
				if (Option.isSome(disk.size(name))) disk.remove(name)
				disk.rename(partial, name)
			}
		})
		yield* change(HashMap.set(id, name))
		return name
	})

	// The kept file of a ticket when it is still whole on disk.
	const whole = Effect.fnUntraced(function* (id: DocumentId) {
		const known = yield* Effect.try({
			catch: failed,
			try: () => pipe(registry.get(keptAtom), HashMap.get(id), Option.filter(isWhole))
		})
		if (Option.isNone(known)) yield* change(HashMap.remove(id))
		return known
	})

	const fetch = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const known = yield* whole(id)
		if (Option.isSome(known)) return known.value
		const at = MutableRef.get(epoch)
		const document = yield* read
		return yield* lock.withPermit(store(at, id, document))
	})

	// Drops every file but the tickets asked for, unless a sign-out came first. A wanted one stays even when its size reads as nothing, which is also how iOS answers when it cannot tell; a file that cannot be removed stays for the next time.
	const prune = Effect.fnUntraced(function* (at: number, ids: readonly DocumentId[]) {
		if (at !== MutableRef.get(epoch)) return
		const seen = yield* look
		yield* pipe(
			seen.found,
			HashMap.filter((_, id) => Array.contains(ids, id)),
			Function.constant,
			change
		)
		yield* pipe(
			seen.names,
			Array.filter(name => !Option.exists(idOf(name), id => Array.contains(ids, id))),
			Effect.forEach(
				name =>
					Effect.ignore(Effect.try({catch: failed, try: () => disk.remove(name)}), {
						log: 'Warn',
						message: TICKET_FAILED
					}),
				{concurrency: 1, discard: true}
			)
		)
	})

	return {
		clear: lock.withPermit(
			Effect.gen(function* () {
				MutableRef.increment(epoch)
				yield* change(HashMap.empty)
				yield* Effect.mapError(empty, cause => SnapshotError.make({cause}))
			})
		),
		// Downloads and keeps one ticket on this iPhone without opening it.
		download: <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) => Effect.asVoid(fetch(id, read)),
		// Keep downloaded history until its booking leaves the board. A sign-out stops pending downloads.
		keep: Effect.fnUntraced(
			function* <E>(
				ids: readonly DocumentId[],
				read: (id: DocumentId) => Effect.Effect<BookingDocument, E>,
				retained: readonly DocumentId[] = ids
			) {
				const at = MutableRef.get(epoch)
				yield* lock.withPermit(prune(at, retained))
				yield* Effect.forEach(
					ids,
					id =>
						at === MutableRef.get(epoch)
							? Effect.ignore(fetch(id, read(id)), {log: 'Warn', message: TICKET_FAILED})
							: Effect.void,
					{concurrency: 1, discard: true}
				)
			},
			Effect.ignore({log: 'Warn', message: TICKET_FAILED})
		),
		// The file of a ticket, read from the server and kept first when the iPhone has none.
		open: <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) => Effect.map(fetch(id, read), disk.uri),
		// The tickets whole on the iPhone now and after every change.
		saved: Atom.toStream(keptAtom).pipe(
			Stream.map(entries => Array.sort(HashMap.keys(entries), String.Order)),
			Stream.changesWith(Array.makeEquivalence<DocumentId>(String.Equivalence)),
			Stream.provideService(AtomRegistry.AtomRegistry, registry)
		),
		// Which tickets are whole on disk; a folder that cannot be read leaves what was known.
		scan: lock.withPermit(
			look.pipe(
				Effect.flatMap(seen => change(Function.constant(seen.found))),
				Effect.ignore({log: 'Warn', message: TICKET_FAILED})
			)
		)
	}
}
