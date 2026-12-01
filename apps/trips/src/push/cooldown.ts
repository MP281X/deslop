import {Clock, Duration, Effect, HashMap, Option, Ref, pipe} from 'effect'

const RETRY_AFTER = Duration.toMillis(Duration.minutes(1))

// Push rounds can wake repeatedly for the same flight. A failed target waits from the answer, not the round's start.
export const cooldowns = Effect.gen(function* () {
	const until = yield* Ref.make(HashMap.empty<string, number>())
	return {
		defer: Effect.fnUntraced(function* (key: string) {
			const now = yield* Clock.currentTimeMillis
			yield* Ref.update(until, entries =>
				pipe(
					entries,
					HashMap.filter(time => time > now),
					HashMap.set(key, now + RETRY_AFTER)
				)
			)
		}),
		held: Effect.fnUntraced(function* (key: string) {
			const now = yield* Clock.currentTimeMillis
			return pipe(
				yield* Ref.get(until),
				HashMap.get(key),
				Option.exists(time => time > now)
			)
		})
	}
})
