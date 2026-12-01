import {Array, Deferred, Effect, Filter, Function, Option, Ref, Stream, pipe} from 'effect'

import {hasMeaningfulMove} from '#contracts'
import type {MoveVisitor} from '#contracts'

// Each join owns its sender. Only a meaningful move from the last acknowledged position can start it again.
export const cursorPublisher = Effect.fnUntraced(function* (moves: Stream.Stream<Option.Option<MoveVisitor>>) {
	const published = yield* Ref.make<Option.Option<MoveVisitor>>(Option.none())
	return function withMoves<A, E, R, E2, R2>(
		join: Stream.Stream<A, E, R>,
		send: (move: MoveVisitor) => Effect.Effect<void, E2, R2>
	) {
		return Stream.unwrap(
			Effect.gen(function* () {
				const joined = yield* Deferred.make<void>()
				const last = yield* Ref.get(published)
				const pending = pipe(
					moves,
					Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
					Stream.dropWhile(move => Option.exists(last, sent => !hasMeaningfulMove(sent, move))),
					Stream.changesWith((previous, next) => !hasMeaningfulMove(previous, next)),
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.throttle({cost: Array.length, duration: '50 millis', units: 1}),
					Stream.tap(move =>
						pipe(
							send(move),
							Effect.tap(() => Ref.set(published, Option.some(move))),
							Effect.ignore({log: 'Debug', message: 'The cursor move did not reach the room'})
						)
					)
				)
				return pipe(
					join,
					Stream.onFirst(() => Deferred.succeed(joined, undefined)),
					Stream.drainFork(Stream.flatMap(Stream.fromEffect(Deferred.await(joined)), () => pending))
				)
			})
		)
	}
})
