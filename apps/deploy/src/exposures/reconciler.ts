import {Deferred, Duration, Effect, Exit, Number, Option, Predicate, Ref} from 'effect'
import type {Equivalence} from 'effect'

// Swap before reading saved rows so requests made during a pass share the next one.
export const makeReconciler = Effect.fn('Reconciler.makeReconciler')(function* <A, E>(
	pass: Effect.Effect<A, E>,
	finished: (outcome: A) => boolean,
	unchanged: Equivalence.Equivalence<A>
) {
	const pending = Effect.gen(function* () {
		const answer = yield* Deferred.make<A, E>()
		const wake = yield* Deferred.make<void>()
		return {answer, wake}
	})
	const waiting = yield* Ref.make(yield* pending)
	const interval = Duration.seconds(30)
	const retry = yield* Ref.make(Option.none<{readonly outcome: Option.Option<A>; readonly seconds: number}>())
	// oxlint-disable-next-line @deslop/lint/every-so-often -- Its wait grows after each failure and a caller awaits the pass, which is a round itself.
	yield* Effect.gen(function* () {
		const next = yield* Ref.get(waiting)
		const last = Option.getOrUndefined(yield* Ref.get(retry))
		yield* Effect.timeoutOption(
			Deferred.await(next.wake),
			Predicate.isUndefined(last) ? interval : Duration.seconds(last.seconds)
		)
		yield* Ref.set(waiting, yield* pending)
		const exit = yield* Effect.exit(pass)
		yield* Deferred.done(next.answer, exit)
		if (Exit.isSuccess(exit) && finished(exit.value)) return yield* Ref.set(retry, Option.none())
		const outcome = Exit.match(exit, {onFailure: Option.none<A>, onSuccess: Option.some})
		yield* Ref.set(
			retry,
			Option.some({
				outcome,
				seconds:
					Predicate.isNotUndefined(last) && Option.makeEquivalence(unchanged)(last.outcome, outcome)
						? Number.min(last.seconds * 2, Duration.toSeconds(interval))
						: 5
			})
		)
	}).pipe(Effect.forever, Effect.forkScoped)
	return {
		request: Effect.gen(function* () {
			const next = yield* Ref.get(waiting)
			yield* Deferred.succeed(next.wake, undefined)
			return yield* Deferred.await(next.answer)
		})
	}
})
