import assert from 'node:assert/strict'

import {it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	Fiber,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Stream,
	String,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {AuthError} from '@deslop/runtime/shared/auth'

import {makeTickets, makeWake, resumeTicketRead} from './screen.ts'
import type {TicketDisk} from './screen.ts'

import {BookingDocument, DocumentId} from '#rides/contract.ts'
import type {DocumentMime} from '#rides/contract.ts'

const PDF = DocumentId.make('0f6a3b1e-4c1d-4a8e-9b3a-2f1e6d7c8b9a')
const PASS = DocumentId.make('1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d')
const GONE = DocumentId.make('2b3c4d5e-6f7a-4b2c-9d3e-4f5a6b7c8d9e')

function memoryDisk(options: {readonly short?: true} = {}) {
	const files = MutableHashMap.empty<string, Uint8Array>()
	return {
		disk: {
			clear: () => {
				MutableHashMap.clear(files)
			},
			list: () => Array.fromIterable(MutableHashMap.keys(files)),
			remove: name => {
				MutableHashMap.remove(files, name)
			},
			rename: (from, to) => {
				MutableHashMap.set(files, to, Option.getOrThrow(MutableHashMap.get(files, from)))
				MutableHashMap.remove(files, from)
			},
			size: name =>
				pipe(
					files,
					MutableHashMap.get(name),
					Option.map(bytes => bytes.length)
				),
			uri: name => `file:///tickets/${name}`,
			// A full disk can cut a write short without an error.
			write: (name, bytes) => {
				MutableHashMap.set(files, name, options.short === true ? bytes.subarray(1) : bytes)
			}
		} satisfies TicketDisk,
		files
	}
}

function document(id: DocumentId, mime: DocumentMime) {
	return BookingDocument.make({data: new Uint8Array([1, 2, 3]), id, mime})
}

function saved<E>(tickets: ReturnType<typeof makeTickets<E>>) {
	return Effect.map(Stream.runHead(tickets.saved), Option.getOrThrow)
}

it.effect(
	'shows the whole tickets on launch without reading them, and the next board drops a write a crash cut off',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		MutableHashMap.set(memory.files, `${PDF}.pdf`, new Uint8Array([1]))
		MutableHashMap.set(memory.files, `${PASS}.pkpass.partial`, new Uint8Array([1]))
		MutableHashMap.set(memory.files, `${GONE}.jpg`, new Uint8Array())
		MutableHashMap.set(memory.files, 'notes.txt', new Uint8Array([1]))
		const tickets = makeTickets(memory.disk)
		yield* tickets.scan
		assert.deepStrictEqual(yield* saved(tickets), [PDF])
		// The kept file opens without the server.
		assert.strictEqual(yield* tickets.open(PDF, Effect.die('read')), `file:///tickets/${PDF}.pdf`)
		yield* tickets.keep([PDF], () => Effect.die('read'))
		assert.deepStrictEqual(Array.fromIterable(MutableHashMap.keys(memory.files)), [`${PDF}.pdf`])
	})
)

function check(locked: MutableRef.MutableRef<boolean>, call: string, broken: string) {
	assert.ok(call !== broken || !MutableRef.get(locked), 'locked')
}

it.effect(
	'a folder that cannot be read or cleaned for a moment never costs a saved ticket',
	Effect.fnUntraced(function* () {
		for (const broken of ['list', 'remove', 'size', 'unknown size'] as const) {
			const memory = memoryDisk()
			MutableHashMap.set(memory.files, `${PDF}.pdf`, new Uint8Array([1]))
			MutableHashMap.set(memory.files, `${PASS}.pkpass.partial`, new Uint8Array([1]))
			const locked = MutableRef.make(true)
			const tickets = makeTickets<string>({
				...memory.disk,
				list: () => {
					check(locked, 'list', broken)
					return memory.disk.list()
				},
				remove: name => {
					check(locked, 'remove', broken)
					memory.disk.remove(name)
				},
				size: name => {
					check(locked, 'size', broken)
					// iOS answers zero when it cannot tell a size.
					return broken === 'unknown size' && MutableRef.get(locked) ? Option.some(0) : memory.disk.size(name)
				}
			})
			// The traveller has no network: nothing can be downloaded again.
			yield* tickets.scan
			yield* tickets.keep([PDF], () => Effect.fail('offline'))
			MutableRef.set(locked, false)
			yield* tickets.keep([PDF], () => Effect.fail('offline'))
			assert.strictEqual(yield* tickets.open(PDF, Effect.die('offline')), `file:///tickets/${PDF}.pdf`, broken)
			assert.deepStrictEqual(yield* saved(tickets), [PDF], broken)
		}
	})
)

it.effect(
	'never shows again what a sign-out could not remove, and removes it on the next look',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const stuck = MutableRef.make(true)
		const tickets = makeTickets({
			...memory.disk,
			clear: () => {
				assert.ok(!MutableRef.get(stuck), 'locked')
				memory.disk.clear()
			}
		})
		yield* tickets.open(PDF, Effect.succeed(document(PDF, 'application/pdf')))
		yield* Effect.flip(tickets.clear)
		yield* tickets.scan
		assert.deepStrictEqual(yield* saved(tickets), [])
		MutableRef.set(stuck, false)
		yield* tickets.scan
		assert.deepStrictEqual([yield* saved(tickets), MutableHashMap.size(memory.files)], [[], 0])

		// A ticket opened before the next look goes into an emptied folder, so that look keeps it.
		yield* tickets.open(PASS, Effect.succeed(document(PASS, 'application/vnd.apple.pkpass')))
		MutableRef.set(stuck, true)
		yield* Effect.flip(tickets.clear)
		MutableRef.set(stuck, false)
		yield* tickets.open(PDF, Effect.succeed(document(PDF, 'application/pdf')))
		yield* tickets.scan
		assert.deepStrictEqual([yield* saved(tickets), MutableHashMap.size(memory.files)], [[PDF], 1])
	})
)

it.effect(
	'keeps the tickets of the board, Wallet passes whole, drops the rest and never keeps a short write',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		MutableHashMap.set(memory.files, `${GONE}.pdf`, new Uint8Array([1]))
		MutableHashMap.set(memory.files, `${GONE}.pdf.codes`, new Uint8Array([1]))
		MutableHashMap.set(memory.files, `${PDF}.pdf.codes`, new Uint8Array([1]))
		const tickets = makeTickets(memory.disk)
		yield* tickets.keep([PDF, PASS], id =>
			Effect.succeed(document(id, id === PASS ? 'application/vnd.apple.pkpass' : 'application/pdf'))
		)
		assert.deepStrictEqual(yield* saved(tickets), Array.sort([PDF, PASS], String.Order))
		assert.deepStrictEqual(
			Array.sort(MutableHashMap.keys(memory.files), String.Order),
			Array.sort([`${PASS}.pkpass`, `${PDF}.pdf`, `${PDF}.pdf.codes`], String.Order)
		)

		const short = memoryDisk({short: true})
		const cut = makeTickets(short.disk)
		assert.strictEqual(
			(yield* Effect.flip(cut.open(PDF, Effect.succeed(document(PDF, 'application/pdf'))))).message,
			'The ticket could not be kept on this iPhone.'
		)
		assert.strictEqual(MutableHashMap.size(short.files), 0)
		assert.deepStrictEqual(yield* saved(cut), [])
	})
)

it.effect(
	'a sign-out during a download writes nothing for the old account',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets(memory.disk)
		const reading = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const fiber = yield* Effect.forkChild(
			tickets.keep([PDF], id =>
				Effect.andThen(
					Deferred.succeed(reading, undefined),
					Effect.as(Deferred.await(release), document(id, 'application/pdf'))
				)
			)
		)
		yield* Deferred.await(reading)
		yield* tickets.clear
		yield* Deferred.succeed(release, undefined)
		yield* Fiber.join(fiber)
		assert.strictEqual(MutableHashMap.size(memory.files), 0)
		assert.deepStrictEqual(yield* saved(tickets), [])
	})
)

it.effect(
	'resumes after an outage, retaining an older saved pass and opening both tickets offline',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets<AuthError>(memory.disk)
		const attempts = MutableRef.make(0)
		yield* tickets.open(PASS, Effect.succeed(document(PASS, 'application/vnd.apple.pkpass')))
		const changes = yield* tickets.saved.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild)
		const fiber = yield* Effect.forkChild(
			tickets.keep([PASS, PDF], id =>
				Effect.suspend(() =>
					MutableRef.incrementAndGet(attempts) < 3
						? Effect.fail(AuthError.make({message: 'Offline', reason: 'Unavailable'}))
						: Effect.succeed(document(id, 'application/pdf'))
				).pipe(resumeTicketRead(Function.constTrue))
			)
		)
		yield* TestClock.adjust('1 minute')
		yield* Fiber.join(fiber)
		assert.strictEqual(MutableRef.get(attempts), 3)
		assert.deepStrictEqual(yield* Fiber.join(changes), [[PASS], [PDF, PASS]])
		assert.strictEqual(yield* tickets.open(PDF, Effect.die('offline')), `file:///tickets/${PDF}.pdf`)
		assert.strictEqual(yield* tickets.open(PASS, Effect.die('offline')), `file:///tickets/${PASS}.pkpass`)
	})
)

it.effect(
	'stops a ticket read on a refusal or a changed account',
	Effect.fnUntraced(function* () {
		const attempts = MutableRef.make(0)
		const refused = AuthError.make({message: 'Refused', reason: 'Refused'})
		const offline = AuthError.make({message: 'Offline', reason: 'Unavailable'})
		for (const error of [refused, offline]) {
			const failure = yield* pipe(
				Effect.sync(() => MutableRef.increment(attempts)),
				Effect.andThen(Effect.fail(error)),
				resumeTicketRead(() => error === refused),
				Effect.flip
			)
			assert.strictEqual(failure, error)
		}
		assert.strictEqual(MutableRef.get(attempts), 2)
	})
)

it.effect(
	'fetches and writes each ticket once across concurrent keep and open, without blocking other tickets',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const writes = MutableRef.make(0)
		const reads = MutableRef.make(0)
		const tickets = makeTickets({
			...memory.disk,
			write: (name, bytes) => {
				MutableRef.increment(writes)
				memory.disk.write(name, bytes)
			}
		})
		const started = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const readPdf = Effect.gen(function* () {
			MutableRef.increment(reads)
			yield* Deferred.succeed(started, undefined)
			yield* Deferred.await(release)
			return document(PDF, 'application/pdf')
		})
		const keeping = yield* Effect.forkChild(tickets.keep([PDF], () => readPdf))
		yield* Deferred.await(started)
		const opening = yield* Effect.forkChild(tickets.open(PDF, readPdf))
		// Another document downloads concurrently without waiting for the first.
		assert.strictEqual(
			yield* tickets.open(PASS, Effect.succeed(document(PASS, 'application/vnd.apple.pkpass'))),
			`file:///tickets/${PASS}.pkpass`
		)
		yield* Deferred.succeed(release, undefined)
		yield* Fiber.join(keeping)
		assert.strictEqual(yield* Fiber.join(opening), `file:///tickets/${PDF}.pdf`)
		assert.deepStrictEqual([MutableRef.get(reads), MutableRef.get(writes)], [1, 2])
		assert.deepStrictEqual(yield* saved(tickets), Array.sort([PDF, PASS], String.Order))
	})
)

it.effect(
	'a cancelled preview never cancels keeping the file, and a failed download can be tried again',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const reads = MutableRef.make(0)
		const writes = MutableRef.make(0)
		const tickets = makeTickets<AuthError>({
			...memory.disk,
			write: (name, bytes) => {
				MutableRef.increment(writes)
				memory.disk.write(name, bytes)
			}
		})
		const started = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const readPdf = Effect.gen(function* () {
			MutableRef.increment(reads)
			yield* Deferred.succeed(started, undefined)
			yield* Deferred.await(release)
			return document(PDF, 'application/pdf')
		})
		// Preview starts first, keep joins, then preview is cancelled.
		const preview = yield* Effect.forkChild(tickets.open(PDF, readPdf))
		yield* Deferred.await(started)
		const keeping = yield* Effect.forkChild(tickets.keep([PDF], () => readPdf))
		yield* Effect.yieldNow
		yield* Fiber.interrupt(preview)
		yield* Deferred.succeed(release, undefined)
		yield* Fiber.join(keeping)
		assert.deepStrictEqual([MutableRef.get(reads), MutableRef.get(writes)], [1, 1])
		assert.deepStrictEqual(yield* saved(tickets), [PDF])

		// A failed download clears its in-flight slot so the next try succeeds.
		const failed = AuthError.make({message: 'Offline', reason: 'Unavailable'})
		const first = yield* Effect.flip(tickets.open(PASS, Effect.fail(failed)))
		assert.strictEqual(first, failed)
		assert.strictEqual(
			yield* tickets.open(PASS, Effect.succeed(document(PASS, 'application/vnd.apple.pkpass'))),
			`file:///tickets/${PASS}.pkpass`
		)
	})
)

it.effect(
	'a new sign-in never shares an earlier sign-in’s in-flight read or lets it overwrite disk',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets(memory.disk)
		const started = yield* Deferred.make<void>()
		const releaseOld = yield* Deferred.make<void>()
		const oldBytes = new Uint8Array([9, 9, 9])
		const newBytes = new Uint8Array([1, 2, 3, 4])
		const oldOpen = yield* Effect.forkChild(
			Effect.flip(
				tickets.open(
					PDF,
					Effect.andThen(
						Deferred.succeed(started, undefined),
						Effect.as(
							Deferred.await(releaseOld),
							BookingDocument.make({data: oldBytes, id: PDF, mime: 'application/pdf'})
						)
					)
				)
			)
		)
		yield* Deferred.await(started)
		yield* tickets.clear
		// New sign-in fetches its own bytes immediately while old read is still pending.
		assert.strictEqual(
			yield* tickets.open(
				PDF,
				Effect.succeed(BookingDocument.make({data: newBytes, id: PDF, mime: 'application/pdf'}))
			),
			`file:///tickets/${PDF}.pdf`
		)
		yield* Deferred.succeed(releaseOld, undefined)
		yield* Fiber.join(oldOpen)
		assert.deepStrictEqual(MutableHashMap.get(memory.files, `${PDF}.pdf`), Option.some(newBytes))
	})
)

it.effect(
	'pruning a removed booking cancels its in-flight keep download so it is never written back',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets(memory.disk)
		const started = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const keeping = yield* Effect.forkChild(
			tickets.keep([PDF], id =>
				Effect.uninterruptible(
					Effect.andThen(
						Deferred.succeed(started, undefined),
						Effect.as(Deferred.await(release), document(id, 'application/pdf'))
					)
				)
			)
		)
		yield* Deferred.await(started)
		yield* Fiber.interrupt(keeping)
		yield* tickets.keep([], () => Effect.die('read'))
		yield* Deferred.succeed(release, undefined)
		yield* Effect.yieldNow
		assert.strictEqual(MutableHashMap.size(memory.files), 0)
		assert.deepStrictEqual(yield* saved(tickets), [])
	})
)

it.effect(
	'opening a ticket wakes a sleeping background retry at once and resets its backoff',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets<AuthError>(memory.disk)
		const online = makeWake()
		const offline = MutableRef.make(true)
		const attempts = MutableRef.make(0)
		function read(id: DocumentId) {
			const wake = Effect.zipWith(tickets.woken(id), online.arm, (ticket, back) => Effect.raceFirst(ticket, back))
			return Effect.suspend(() => {
				MutableRef.increment(attempts)
				return MutableRef.get(offline)
					? Effect.fail(AuthError.make({message: 'Offline', reason: 'Unavailable'}))
					: Effect.succeed(document(id, 'application/pdf'))
			}).pipe(resumeTicketRead(Function.constTrue, {wake}))
		}

		// Let keep exhaust 1s + 2s + 4s + 8s and enter the 10-second backoff sleep.
		const keeping = yield* Effect.forkChild(tickets.keep([PDF], read))
		yield* TestClock.adjust('16 seconds')
		const beforeTap = MutableRef.get(attempts)
		assert.strictEqual(beforeTap, 5)

		// User taps while still offline: wakes immediately (attempt 6) and resets backoff from 10s to 1s.
		const opening = yield* Effect.forkChild(tickets.open(PDF, read(PDF)))
		yield* Effect.yieldNow
		assert.strictEqual(MutableRef.get(attempts), Number.increment(beforeTap))

		// Connection returns 500ms later: reconnect wake opens at once without waiting 10s.
		MutableRef.set(offline, false)
		yield* online.pulse
		assert.strictEqual(yield* Fiber.join(opening), `file:///tickets/${PDF}.pdf`)
		yield* Fiber.join(keeping)
		assert.strictEqual(MutableRef.get(attempts), beforeTap + 2)
	})
)

it.effect(
	'a tap during a slow in-flight attempt is not lost and does not wait out the 10-second backoff',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets<AuthError>(memory.disk)
		const attempts = MutableRef.make(0)
		function read(id: DocumentId) {
			return Effect.gen(function* () {
				const count = MutableRef.updateAndGet(attempts, Number.increment)
				yield* Effect.sleep('2 seconds')
				return yield* count <= 5
					? AuthError.make({message: 'Offline', reason: 'Unavailable'})
					: Effect.succeed(document(id, 'application/pdf'))
			}).pipe(resumeTicketRead(Function.constTrue, {wake: tickets.woken(id)}))
		}

		// Exhaust 1s + 2s + 4s + 8s backoffs (each with a 2s attempt) and pause mid-attempt on attempt 5 (t = 24s).
		const keeping = yield* Effect.forkChild(tickets.keep([PDF], read))
		yield* TestClock.adjust('24 seconds')
		assert.strictEqual(MutableRef.get(attempts), 5)

		// Tap lands while attempt 5 is still in flight; attempt 5 fails 1s later and retries at once instead of sleeping 10s.
		const opening = yield* Effect.forkChild(tickets.open(PDF, read(PDF)))
		yield* Effect.yieldNow
		yield* TestClock.adjust('3 seconds')
		assert.strictEqual(yield* Fiber.join(opening), `file:///tickets/${PDF}.pdf`)
		yield* Fiber.join(keeping)
		assert.strictEqual(MutableRef.get(attempts), 6)
	})
)

it.effect(
	'a late tap on the last retry attempt resets the retry budget instead of failing at once',
	Effect.fnUntraced(function* () {
		const memory = memoryDisk()
		const tickets = makeTickets<AuthError>(memory.disk)
		const online = makeWake()
		const offline = MutableRef.make(true)
		const attempts = MutableRef.make(0)
		function read(id: DocumentId) {
			const wake = Effect.zipWith(tickets.woken(id), online.arm, (ticket, back) => Effect.raceFirst(ticket, back))
			return Effect.suspend(() => {
				MutableRef.increment(attempts)
				return MutableRef.get(offline)
					? Effect.fail(AuthError.make({message: 'Offline', reason: 'Unavailable'}))
					: Effect.succeed(document(id, 'application/pdf'))
			}).pipe(resumeTicketRead(Function.constTrue, {wake}))
		}

		// Advance 130 seconds into an outage (inside the 16th and final backoff sleep, 1+2+4+8+11*10 = 125s).
		const keeping = yield* Effect.forkChild(tickets.keep([PDF], read))
		yield* TestClock.adjust('130 seconds')
		assert.strictEqual(MutableRef.get(attempts), 16)

		// Tap while still offline: triggers attempt 17 AND resets budget so it keeps retrying instead of failing immediately.
		const opening = yield* Effect.forkChild(tickets.open(PDF, read(PDF)))
		yield* Effect.yieldNow
		assert.strictEqual(MutableRef.get(attempts), 17)

		// Connection returns 1 second later and the ticket opens cleanly.
		MutableRef.set(offline, false)
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* Fiber.join(opening), `file:///tickets/${PDF}.pdf`)
		yield* Fiber.join(keeping)
	})
)
