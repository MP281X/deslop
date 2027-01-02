import {
	Array,
	Deferred,
	Duration,
	Effect,
	Fiber,
	Function,
	HashMap,
	HashSet,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Record,
	Result,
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

import {DocumentId, RidesError} from '#rides/contract.ts'
import type {BookingDocument, DocumentMime} from '#rides/contract.ts'

const EXTENSIONS = {
	'application/pdf': 'pdf',
	'application/vnd.apple.pkpass': 'pkpass',
	'image/jpeg': 'jpg'
} satisfies Record.ReadonlyRecord<DocumentMime, string>
const TICKET_FAILED = 'The ticket could not be kept on this iPhone.'

// A wake signal: `arm` captures the current signal before work starts, so a `pulse` arriving mid-attempt still wakes the wait that follows.
export function makeWake() {
	const next = MutableRef.make(Deferred.makeUnsafe<void>())
	return {
		arm: Effect.sync(() => Deferred.await(MutableRef.get(next))),
		pulse: Effect.sync(() => {
			const current = MutableRef.getAndSet(next, Deferred.makeUnsafe<void>())
			Deferred.doneUnsafe(current, Effect.void)
		})
	}
}

function retryDelay(remaining: number, streak: number) {
	return remaining === 0 ? Duration.zero : Duration.min(Duration.seconds(2 ** streak), Duration.seconds(10))
}

function advanceRetry(
	left: MutableRef.MutableRef<number>,
	streak: MutableRef.MutableRef<number>,
	woken: Option.Option<void>
) {
	const pulsed = Option.isSome(woken)
	MutableRef.set(streak, pulsed ? 0 : Number.increment(MutableRef.get(streak)))
	MutableRef.set(left, pulsed ? 16 : Number.decrement(MutableRef.get(left)))
}

// Wait for a dropped connection only for the sign-in that asked. Disk failures, missing tickets
// and refusals need action. A wake (opening the ticket or reconnecting) ends the backoff sleep at once and resets its streak and retry budget.
export function resumeTicketRead(
	active: () => boolean,
	options: {readonly wake?: Effect.Effect<Effect.Effect<void>>} = {}
) {
	const wake = options.wake ?? Effect.succeed(Effect.never)
	return Effect.fnUntraced(function* <A, E>(read: Effect.Effect<A, E>) {
		const left = MutableRef.make(16)
		const streak = MutableRef.make(0)
		while (MutableRef.get(left) >= 0) {
			const wait = yield* wake
			const answer = yield* Effect.result(read)
			if (Result.isSuccess(answer)) return answer.success
			if (!isDropped(answer.failure) || !active()) return yield* Effect.fail(answer.failure)
			const remaining = MutableRef.get(left)
			const woken = yield* Effect.timeoutOption(wait, retryDelay(remaining, MutableRef.get(streak)))
			if (!active() || (remaining === 0 && Option.isNone(woken))) return yield* Effect.fail(answer.failure)
			advanceRetry(left, streak, woken)
		}
		return yield* read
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
	return RidesError.make({cause: Option.some(cause), message: TICKET_FAILED})
}

// The tickets kept whole on the iPhone, each written under a temporary name, checked and only then named. Built without running anything, so a sign-out can clear it before the app's layers are up.
export function makeTickets<E = never>(disk: TicketDisk) {
	type Pending = {
		readonly at: number
		readonly cancelled: MutableRef.MutableRef<boolean>
		readonly done: Deferred.Deferred<string, E | RidesError>
		readonly fiber: MutableRef.MutableRef<Option.Option<Fiber.Fiber<void>>>
		readonly opens: MutableRef.MutableRef<number>
		readonly wake: ReturnType<typeof makeWake>
	}
	const registry = AtomRegistry.make()
	const keptAtom = Atom.keepAlive(Atom.make(HashMap.empty<DocumentId, string>()))
	// A sign-out moves to the next epoch; a ticket read under an earlier one is never written.
	const epoch = MutableRef.make(0)
	const lock = Semaphore.makeUnsafe(1)
	// One download per document and sign-in epoch, so opening a ticket while it is being kept reads and writes it once.
	const pending = MutableHashMap.empty<DocumentId, Pending>()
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
	const store = Effect.fnUntraced(function* (entry: Pending, id: DocumentId, document: BookingDocument) {
		if (entry.at !== MutableRef.get(epoch) || MutableRef.get(entry.cancelled)) return yield* failed('signed out')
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

	const cancel = Effect.fnUntraced(function* (entry: Pending, reason: string) {
		MutableRef.set(entry.cancelled, true)
		yield* Deferred.fail(entry.done, failed(reason))
		const fiber = MutableRef.get(entry.fiber)
		if (Option.isSome(fiber)) yield* Effect.forkDetach(Fiber.interrupt(fiber.value))
	})

	const join = Effect.fnUntraced(function* (
		id: DocumentId,
		read: Effect.Effect<BookingDocument, E>,
		options: {readonly opened: boolean}
	) {
		const known = yield* whole(id)
		if (Option.isSome(known)) return known.value
		const at = MutableRef.get(epoch)
		const active = MutableHashMap.get(pending, id)
		if (Option.isSome(active) && active.value.at === at) {
			if (options.opened) {
				MutableRef.increment(active.value.opens)
				// Opening a ticket whose background keep is sleeping in retry backoff wakes its next try at once.
				yield* active.value.wake.pulse
			}
			return active.value
		}
		const done = Deferred.makeUnsafe<string, E | RidesError>()
		const entry: Pending = {
			at,
			cancelled: MutableRef.make(false),
			done,
			fiber: MutableRef.make(Option.none()),
			opens: MutableRef.make(options.opened ? 1 : 0),
			wake: makeWake()
		}
		MutableHashMap.set(pending, id, entry)
		// Detached so a cancelled preview never stops keeping the file, or strands another caller.
		const fiber = yield* read.pipe(
			Effect.flatMap(document => lock.withPermit(store(entry, id, document))),
			Effect.interruptible,
			Effect.onExit(exit => {
				if (pipe(pending, MutableHashMap.get(id), Option.contains(entry))) MutableHashMap.remove(pending, id)
				return Deferred.done(done, exit)
			}),
			Effect.exit,
			Effect.asVoid,
			Effect.forkDetach
		)
		MutableRef.set(entry.fiber, Option.some(fiber))
		return entry
	})

	const fetch = Effect.fnUntraced(function* (
		id: DocumentId,
		read: Effect.Effect<BookingDocument, E>,
		options: {readonly opened: boolean}
	) {
		const step = yield* Effect.uninterruptible(join(id, read, options))
		if (Predicate.isString(step)) return step
		if (!options.opened) return yield* Deferred.await(step.done)
		return yield* Effect.ensuring(
			Deferred.await(step.done),
			Effect.sync(() => {
				MutableRef.decrement(step.opens)
			})
		)
	})

	// Drops every file but the tickets asked for, unless a sign-out came first. A wanted one stays even when its size reads as nothing, which is also how iOS answers when it cannot tell; a file that cannot be removed stays for the next time.
	const prune = Effect.fnUntraced(function* (at: number, ids: readonly DocumentId[]) {
		if (at !== MutableRef.get(epoch)) return
		const wanted = HashSet.fromIterable(ids)
		for (const pair of Array.fromIterable(pending)) {
			if (!HashSet.has(wanted, pair[0]) && MutableRef.get(pair[1].opens) === 0) {
				MutableHashMap.remove(pending, pair[0])
				yield* cancel(pair[1], 'pruned')
			}
		}
		const seen = yield* look
		yield* pipe(
			seen.found,
			HashMap.filter((_, id) => Array.contains(ids, id)),
			Function.constant,
			change
		)
		yield* pipe(
			seen.names,
			Array.filter(name => !Option.exists(idOf(String.replace(name, /\.codes$/u, '')), id => Array.contains(ids, id))),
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
				const active = Array.fromIterable(MutableHashMap.values(pending))
				MutableHashMap.clear(pending)
				for (const entry of active) yield* cancel(entry, 'signed out')
				yield* change(HashMap.empty)
				yield* Effect.mapError(empty, cause => SnapshotError.make({cause}))
			})
		),
		// Keeps each ticket until its booking leaves the board. A sign-out stops pending downloads.
		keep: Effect.fnUntraced(
			function* (ids: readonly DocumentId[], read: (id: DocumentId) => Effect.Effect<BookingDocument, E>) {
				const at = MutableRef.get(epoch)
				yield* lock.withPermit(prune(at, ids))
				yield* Effect.forEach(
					ids,
					id =>
						Effect.ignore(at === MutableRef.get(epoch) ? fetch(id, read(id), {opened: false}) : Effect.void, {
							log: 'Warn',
							message: TICKET_FAILED
						}),
					{concurrency: 4, discard: true}
				)
			},
			Effect.ignore({log: 'Warn', message: TICKET_FAILED})
		),
		// The file of a ticket, read from the server and kept first when the iPhone has none.
		open: (id: DocumentId, read: Effect.Effect<BookingDocument, E>) =>
			Effect.map(fetch(id, read, {opened: true}), disk.uri),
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
		),
		// Arms a wake for an in-flight download before each read attempt so a tap during the attempt is never lost.
		woken: (id: DocumentId) =>
			Effect.flatMap(
				Effect.sync(() => MutableHashMap.get(pending, id)),
				Option.match({onNone: () => Effect.succeed(Effect.never), onSome: entry => entry.wake.arm})
			)
	}
}
