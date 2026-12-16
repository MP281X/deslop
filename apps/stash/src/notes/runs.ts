import {
	Array,
	Context,
	DateTime,
	Effect,
	FiberMap,
	Layer,
	Metric,
	MutableHashMap,
	MutableHashSet,
	Option,
	Order,
	Queue,
	Semaphore,
	Stream,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import type {NoteId} from './contract.ts'

// Notes queued for a worker.
const notesQueued = Metric.counter('stash.notes.queued', {description: 'Notes queued for a worker'})

type Pending = {readonly createdAt: DateTime.Utc; readonly id: NoteId}

// The state that lets organizing runs and the requests that change a note take turns: which notes wait for a worker, which run, and which a run could not record.
export class Runs extends Context.Service<Runs>()('@deslop/stash/notes/runs', {
	make: Effect.gen(function* () {
		const running = yield* FiberMap.make<NoteId>()
		// One token per note queued for a worker.
		const ready = yield* Queue.unbounded<void>()
		// A signal only says when to look for organizing notes, so signals sent while a claim runs wait as one.
		const signals = yield* Queue.sliding<void>(1)
		const rereads = yield* Queue.sliding<void>(1)
		// Claims, starts, stops, removals and a run's writes take turns, so no claim starts a note that is being stopped or deleted.
		const dispatch = yield* Semaphore.make(1)
		const reading = yield* Semaphore.make(8)
		const requests = MutableHashMap.empty<NoteId, Tracer.Span>()
		// Notes whose last run ended without its outcome stored, because every write failed. No claim starts them again until the person asks again or the server restarts, so a storage failure costs one run per note per server run, which asks until it has one answer, at most twice when the provider answers with an error; kept in memory, not in a table.
		const unrecorded = MutableHashSet.empty<NoteId>()
		// Organizing notes waiting for a worker.
		const queued = MutableHashMap.empty<NoteId, Pending>()
		return {
			// Request cancellation before giving up the turn, but keep the fiber registered until cleanup ends.
			cancel: Effect.fn('Runs.cancel')(function* (id: NoteId, options: {removed?: boolean} = {}) {
				if (options.removed === true) {
					MutableHashSet.remove(unrecorded, id)
					MutableHashMap.remove(requests, id)
					MutableHashMap.remove(queued, id)
				}
				const runningFiber = yield* FiberMap.get(running, id)
				for (const fiber of Option.toArray(runningFiber)) {
					fiber.addObserver(() => {
						Queue.offerUnsafe(signals, undefined)
					})
					fiber.interruptUnsafe()
				}
				return runningFiber
			}),
			// Reads the notes waiting and queues every one this server is neither queuing nor running, in one turn, so repeated signals and scans start each note once.
			claim: Effect.fn('Runs.claim')(function* <E, R>(read: Effect.Effect<readonly Pending[], E, R>) {
				yield* pipe(
					yield* read,
					Array.filter(
						note =>
							!MutableHashMap.has(queued, note.id) &&
							!FiberMap.hasUnsafe(running, note.id) &&
							!MutableHashSet.has(unrecorded, note.id)
					),
					Effect.forEach(
						note => {
							MutableHashMap.set(queued, note.id, note)
							return Queue.offer(ready, undefined).pipe(Effect.andThen(Metric.update(notesQueued, 1)), Effect.asVoid)
						},
						{concurrency: 1, discard: true}
					)
				)
			}, Semaphore.withPermit(dispatch)),
			// Takes the turn of whatever writes while a run could be starting or stopping.
			exclusive: Semaphore.withPermit(dispatch),
			isUnrecorded: (id: NoteId) => MutableHashSet.has(unrecorded, id),
			// The cluster also resumes executions independently of the queue.
			reading: Semaphore.withPermit(reading),
			// A commit that leaves a note organizing: the claim looks at once and the run links back to the request.
			requested: Effect.fn('Runs.requested')(function* (id: NoteId, request: Option.Option<Tracer.Span>) {
				MutableHashSet.remove(unrecorded, id)
				Option.map(request, span => MutableHashMap.set(requests, id, span))
				return yield* Queue.offer(signals, undefined)
			}),
			// A manual retry wakes the saved-copy reader. The periodic scan also resumes interrupted updates.
			reread: Queue.offer(rereads, undefined),
			signals: Stream.fromQueue(signals),
			// Starts the queued note that was saved last, once a worker is free, so fresh captures jump ahead of the resumed backlog.
			start: Effect.fn('Runs.start')(function* <A, E, R>(organize: (id: NoteId) => Effect.Effect<A, E, R>) {
				return yield* queued.pipe(
					MutableHashMap.values,
					Array.fromIterable,
					Array.match({
						onEmpty: () => Effect.succeedNone,
						onNonEmpty: waiting => {
							const next = Array.max(waiting, Order.Struct({createdAt: DateTime.Order, id: Order.String}))
							MutableHashMap.remove(queued, next.id)
							return Effect.asSome(FiberMap.run(running, next.id, organize(next.id)))
						}
					})
				)
			}, Semaphore.withPermit(dispatch)),
			takeRequest: Effect.fn('Runs.takeRequest')((id: NoteId) =>
				Effect.sync(() => {
					const request = MutableHashMap.get(requests, id)
					MutableHashMap.remove(requests, id)
					return request
				})
			),
			// The run ended without recording its outcome.
			unrecord: Effect.fn('Runs.unrecord')((id: NoteId) => Effect.sync(() => MutableHashSet.add(unrecorded, id))),
			waitForReread: Effect.timeoutOption(Queue.take(rereads), '1 minute'),
			// A worker waits here for a queued note.
			waiting: Stream.fromQueue(ready)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
