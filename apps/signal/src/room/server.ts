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
	Option,
	Order,
	Queue,
	Stream,
	Struct
} from 'effect'

import {Game, Join, Run, SignalError, digits} from './contract.ts'
import type {Feeling, Move, Moved, Welcome} from './contract.ts'
import {Hall} from './hall.ts'
import type {Line} from './seat.ts'

// How many seconds a game without phones is kept. One that comes back later brings it along.
const WAITS = 60

type Seated = {readonly hall: Hall; readonly line: Line}

const seconds = Effect.map(Clock.monotonicTimeNanos, now => Duration.toSeconds(Duration.nanos(now)))

export class Rooms extends Context.Service<Rooms>()('@deslop/signal/room/server/Rooms', {
	// Games live in memory: after a restart the phones bring them back.
	make: Effect.sync(() => {
		const halls = MutableRef.make<readonly Hall[]>([])
		const seats = MutableHashMap.empty<number, Seated>()

		const enter = Effect.fnUntraced(function* (join: Join, connection: number) {
			const now = yield* seconds
			const kept = Array.filter(MutableRef.get(halls), hall => !hall.isLeft(now, WAITS))
			for (const hall of kept) hall.clear(now)
			const open = Array.filter(kept, hall => hall.suits(join) > 0)
			const own = Array.some(kept, one => one.run === join.game.run)
				? Join.make(Struct.assign(join, {game: Game.make(Struct.assign(join.game, {run: Run.make(yield* digits)}))}))
				: join
			const best = Order.mapInput(Order.Number, (one: Hall) => one.suits(join))
			const hall = Array.isArrayNonEmpty(open) ? Array.max(open, best) : new Hall(own, now)
			const line = yield* Queue.sliding<Welcome>(4)
			MutableRef.set(halls, Array.contains(kept, hall) ? kept : [...kept, hall])
			const seat: Seated = {hall, line}
			MutableHashMap.set(seats, connection, seat)
			hall.enter(own, now, line)
			return seat
		})

		const leave = Effect.fnUntraced(function* (seat: Seated, connection: number) {
			const newest = MutableHashMap.get(seats, connection)
			yield* Effect.sync(() => {
				seat.hall.leave(seat.line)
				// A line that joined again meanwhile keeps its newer seat.
				if (Option.getOrUndefined(newest) === seat) MutableHashMap.remove(seats, connection)
			})
		})

		return {
			feel: Effect.fn('Rooms.feel')(function* (feeling: Feeling) {
				yield* Effect.logInfo('A device played for ten seconds', feeling)
			}),
			join: (join: Join, connection: number) =>
				Effect.acquireRelease(enter(join, connection), seat => leave(seat, connection)).pipe(
					Effect.map(seat => Stream.fromQueue(seat.line)),
					Stream.unwrap
				),
			move: Effect.fn('Rooms.move', {sampled: false})(function* (move: Move, connection: number) {
				const seat = yield* MutableHashMap.get(seats, connection).pipe(
					Effect.fromOption,
					Effect.mapError(() => SignalError.make({message: 'Join a game first'}))
				)
				const answer = yield* Deferred.make<Moved, SignalError>()
				seat.hall.hear(seat.line, {answer, move}, yield* seconds)
				return yield* Deferred.await(answer)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
