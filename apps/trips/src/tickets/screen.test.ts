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
	Option,
	Stream,
	String,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {AuthError} from '@deslop/runtime/shared/auth'

import {makeTickets, resumeTicketRead} from './screen.ts'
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

function saved(tickets: ReturnType<typeof makeTickets>) {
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
			const tickets = makeTickets({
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
		const tickets = makeTickets(memory.disk)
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
