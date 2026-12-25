import {Duration, MutableRef, Option, pipe} from 'effect'

// How long requests go without an answer before a screen says so. A shorter outage, as a server that restarts or a suspended app's dead connection, mends unseen.
const SHOWN_AFTER = Duration.toNanosUnsafe('2 seconds')

// A request this long after the last one failed had the app asleep in between, so the two tell of no outage together.
const ASLEEP_AFTER = Duration.toNanosUnsafe('5 seconds')

// Tells an outage from a moment, by the requests in a row that found no answer.
export function trackOutage() {
	const misses = MutableRef.make(Option.none<{readonly last: bigint; readonly since: bigint}>())
	return {
		answered() {
			MutableRef.set(misses, Option.none())
		},
		// Whether the outage lasts by the end of this miss. It began as the first one ended: a request that waited on a dead connection says nothing yet.
		missed(start: bigint, end: bigint) {
			const since = pipe(
				MutableRef.get(misses),
				Option.filter(miss => start - miss.last < ASLEEP_AFTER),
				Option.match({onNone: () => end, onSome: miss => miss.since})
			)
			MutableRef.set(misses, Option.some({last: end, since}))
			return end - since >= SHOWN_AFTER
		}
	}
}
