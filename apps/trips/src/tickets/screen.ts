import {
	Array,
	Effect,
	Function,
	HashMap,
	HashSet,
	MutableRef,
	Option,
	Record,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String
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
const PARTIAL = '.partial'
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
	const [id, extension] = String.split(name, '.')
	if (!Array.contains(Record.values(EXTENSIONS), extension)) return Option.none()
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
	function change(next: (entries: HashMap.HashMap<DocumentId, string>) => HashMap.HashMap<DocumentId, string>) {
		return Effect.sync(() => registry.update(keptAtom, next))
	}

	// Written under a temporary name and named only once its size is checked, so a cut-off ticket is never opened.
	const store = Effect.fnUntraced(function* (at: number, id: DocumentId, document: BookingDocument) {
		if (at !== MutableRef.get(epoch)) return yield* failed('signed out')
		const name = `${id}.${EXTENSIONS[document.mime]}`
		const partial = `${name}${PARTIAL}`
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
		const name = HashMap.get(registry.get(keptAtom), id)
		if (Option.isNone(name)) return Option.none<string>()
		if (Option.exists(disk.size(name.value), size => size > 0)) return name
		yield* change(HashMap.remove(id))
		return Option.none<string>()
	})

	const fetch = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const known = yield* whole(id)
		if (Option.isSome(known)) return known.value
		const at = MutableRef.get(epoch)
		const document = yield* read
		return yield* lock.withPermit(store(at, id, document))
	})

	// Drops every file but the tickets asked for, unless a sign-out came first.
	const prune = Effect.fnUntraced(function* (at: number, ids: readonly DocumentId[]) {
		if (at !== MutableRef.get(epoch)) return
		const wanted = HashMap.filter(registry.get(keptAtom), (_, id) => Array.contains(ids, id))
		yield* change(Function.constant(wanted))
		const names = HashSet.fromIterable(HashMap.values(wanted))
		yield* Effect.try({
			catch: failed,
			try: () => {
				for (const name of disk.list()) if (!HashSet.has(names, name)) disk.remove(name)
			}
		})
	})

	return {
		clear: lock.withPermit(
			Effect.gen(function* () {
				MutableRef.increment(epoch)
				yield* change(HashMap.empty)
				yield* Effect.try({catch: cause => SnapshotError.make({cause}), try: disk.clear})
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
		// Reads which whole tickets are on disk by name and size alone, never their bytes, and lets go of a write a crash cut off.
		scan: lock.withPermit(
			Effect.try({
				catch: failed,
				try: () =>
					Array.flatMap(disk.list(), name => {
						if (String.endsWith(name, PARTIAL)) {
							disk.remove(name)
							return []
						}
						return Option.match(idOf(name), {
							onNone: () => [],
							onSome: id => (Option.exists(disk.size(name), size => size > 0) ? [[id, name] as const] : [])
						})
					})
			}).pipe(
				Effect.flatMap(found => change(Function.constant(HashMap.fromIterable(found)))),
				// A folder that cannot be read keeps nothing until the next board writes it again.
				Effect.ignore({log: 'Warn', message: TICKET_FAILED})
			)
		)
	}
}
