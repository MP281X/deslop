import {DateTime, Duration, Effect, HashMap, Option, Ref, flow, pipe} from 'effect'

const RETRY_AFTER = Duration.minutes(1)

// Push rounds can wake repeatedly for the same flight. A failed target waits from the answer, not the round's start.
export const cooldowns = Effect.gen(function* () {
	const until = yield* Ref.make(HashMap.empty<string, DateTime.Utc>())
	return {
		defer: Effect.fnUntraced(function* (key: string) {
			const now = yield* DateTime.now
			yield* Ref.update(
				until,
				flow(HashMap.filter(DateTime.isGreaterThan(now)), HashMap.set(key, DateTime.addDuration(now, RETRY_AFTER)))
			)
		}),
		held: Effect.fnUntraced(function* (key: string) {
			const now = yield* DateTime.now
			return pipe(yield* Ref.get(until), HashMap.get(key), Option.exists(DateTime.isGreaterThan(now)))
		})
	}
})
