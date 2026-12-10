import {assert, it} from '@effect/vitest'

import {Array, Context, DateTime, Deferred, Effect, Fiber, Layer, Option, Ref, pipe} from 'effect'

import {Runs} from './runs.ts'

import {NoteId} from '#notes/contract.ts'

const A = NoteId.make('00000000-0000-4000-8000-00000000000a')
const B = NoteId.make('00000000-0000-4000-8000-00000000000b')
const C = NoteId.make('00000000-0000-4000-8000-00000000000c')

const OLD = {createdAt: DateTime.makeUnsafe(1_700_000_000_000), id: A}
const MIDDLE = {createdAt: DateTime.makeUnsafe(1_700_000_060_000), id: B}
const NEW = {createdAt: DateTime.makeUnsafe(1_700_000_120_000), id: C}

// Claims, starts, stops, retries and removals interleave: each note waits in one place, runs once, and only starts again after a claim.
it.effect(
	'keeps each note in one place through claims, starts, stops, retries and removals',
	Effect.fnUntraced(function* () {
		const runs = Context.get(yield* Layer.build(Runs.layer), Runs)
		const gate = Deferred.makeUnsafe<void>()
		const started = yield* Ref.make(Array.empty<NoteId>())
		const fibers = yield* Ref.make(Array.empty<Fiber.Fiber<NoteId>>())
		const organize = Effect.fnUntraced(function* (id: NoteId) {
			yield* Ref.update(started, Array.append(id))
			yield* Deferred.await(gate)
			return id
		})
		const lastStarted = pipe(
			Array.range(1, 20),
			Effect.forEach(() => Effect.yieldNow, {concurrency: 1, discard: true}),
			Effect.andThen(Ref.get(started)),
			Effect.map(ids => Array.last(ids))
		)
		const start = Effect.gen(function* () {
			const fiber = yield* runs.start(organize)
			if (Option.isSome(fiber)) yield* Ref.update(fibers, Array.append(fiber.value))
			return fiber
		})

		// The newest queued note starts first; the older one still waits.
		yield* runs.claim(Effect.succeed([OLD, MIDDLE]))
		assert.isTrue(Option.isSome(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(B))
		assert.isTrue(Option.isSome(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(A))
		assert.isTrue(Option.isNone(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(A))

		// Claiming a note already running adds nothing.
		yield* runs.claim(Effect.succeed([OLD, MIDDLE]))
		assert.isTrue(Option.isNone(yield* start))

		// A stopped note is claimed again; a running note is not.
		yield* runs.stop(A)
		yield* runs.claim(Effect.succeed([OLD, MIDDLE]))
		assert.isTrue(Option.isSome(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(A))

		// A removal takes the note out of the queue, so no worker starts it.
		yield* runs.stop(B)
		yield* runs.claim(Effect.succeed([MIDDLE]))
		yield* runs.forget(B)
		assert.isTrue(Option.isNone(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(A))

		// A note a run could not record waits for a request, which lets a claim take it again.
		yield* runs.unrecord(C)
		yield* runs.claim(Effect.succeed([NEW]))
		assert.isTrue(Option.isNone(yield* start))
		yield* runs.requested(C, Option.none())
		yield* runs.claim(Effect.succeed([NEW]))
		assert.isTrue(Option.isSome(yield* start))
		assert.deepStrictEqual(yield* lastStarted, Option.some(C))

		yield* Effect.forEach(yield* Ref.get(fibers), fiber => Fiber.interrupt(fiber), {concurrency: 1, discard: true})
	})
)
