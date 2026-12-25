import {
	Array,
	Clock,
	Context,
	Deferred,
	Duration,
	Effect,
	Layer,
	MutableHashMap,
	MutableRef,
	Order,
	Queue,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Hall} from './hall.ts'
import type {Line} from './hall.ts'

import {GameState, Join, RideError, Run, digits} from '#room/contract.ts'
import type {Feeling, Move, Moved, Welcome} from '#room/contract.ts'

// How many seconds a game without phones is kept. One that comes back later brings it along.
const WAITS = 60

const seconds = Effect.map(Clock.monotonicTimeNanos, now => Duration.toSeconds(Duration.nanos(now)))

export class Rooms extends Context.Service<Rooms>()('@deslop/ride/room/server/Rooms', {
	// Games live in memory: after a restart the phones bring them back.
	make: Effect.sync(() => {
		const halls = MutableRef.make<readonly Hall[]>([])
		const seats = MutableHashMap.empty<number, {readonly hall: Hall; readonly line: Line}>()

		// The game that suits it best, or its own.
		const enter = Effect.fnUntraced(function* (join: Join, connection: number) {
			const now = yield* seconds
			const kept = Array.filter(MutableRef.get(halls), hall => !hall.isLeft(now, WAITS))
			const open = Array.filter(kept, hall => hall.suits(join) > 0)
			// Its game goes on without it: what it does alone from here is another one.
			const own = Array.some(kept, one => one.run === join.ride.run)
				? Join.make(
						Struct.assign(join, {ride: GameState.make(Struct.assign(join.ride, {run: Run.make(yield* digits)}))})
					)
				: join
			const best = Order.mapInput(Order.Number, (one: Hall) => one.suits(join))
			const hall = Array.isArrayNonEmpty(open) ? Array.max(open, best) : new Hall(own, now)
			const line = yield* Queue.unbounded<Welcome>()
			MutableRef.set(halls, Array.contains(kept, hall) ? kept : [...kept, hall])
			MutableHashMap.set(seats, connection, {hall, line})
			hall.enter(join, now, line)
			return {hall, line}
		})

		return {
			// The phones' own numbers, in the server's log.
			feel: Effect.fn('Rooms.feel')(function* (feeling: Feeling) {
				yield* Effect.logInfo('A phone rode for ten seconds', feeling)
			}),
			join: (join: Join, connection: number) =>
				Effect.acquireRelease(enter(join, connection), seat =>
					Effect.sync(() => {
						seat.hall.leave(seat.line)
						MutableHashMap.remove(seats, connection)
					})
				).pipe(
					Effect.map(seat => Stream.fromQueue(seat.line)),
					Stream.unwrap
				),
			// Twenty times a second from each phone, so its span stays unsampled.
			move: Effect.fn('Rooms.move', {sampled: false})(function* (move: Move, connection: number) {
				const seat = yield* pipe(
					MutableHashMap.get(seats, connection),
					Effect.fromOption,
					Effect.mapError(() => RideError.make({message: 'Join a game first'}))
				)
				const answer = yield* Deferred.make<Moved, RideError>()
				seat.hall.hear(seat.line, {answer, move}, yield* seconds)
				return yield* Deferred.await(answer)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
