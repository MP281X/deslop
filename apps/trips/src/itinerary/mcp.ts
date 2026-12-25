import {Array, DateTime, Duration, Effect, Option, Schema, Struct, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {feederOf} from '#connections/shared.ts'
import {nextRides} from '#home/screen.ts'
import {tripAnswer} from '#home/web.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords, postMove, troubleOf} from '#itinerary/shared.ts'
import {delayOf, divertedOf, landingDelayOf} from '#journey/shared.ts'
import {RidesError, Mode} from '#rides/contract.ts'
import type {RideList} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'
import {afterArrival, arrived, cancelledOf, departureOf, routeOf} from '#rides/shared.ts'

// The tool's output schema is its contract with the client: a plain object, with no class definitions to resolve.
// oxlint-disable-next-line @deslop/lint/schema-class -- the itinerary tool publishes this object inline without JSON Schema references
const Coming = Schema.Struct({
	coming: Schema.Array(
		Schema.Struct({
			// What moved or went wrong beside a late departure and a new platform, which the others say.
			changes: Schema.Array(Schema.String),
			date: Schema.String,
			departs: Schema.String,
			// How late it leaves, or lands once it has left, while its report is fresh, as every surface words it.
			late: Schema.OptionFromOptionalKey(Schema.String),
			mode: Mode,
			// Where it is boarded once posted, with the move when it changed: `Platform 4 → 9`.
			platform: Schema.OptionFromOptionalKey(Schema.String),
			route: Schema.String
		})
	)
})

const showItinerary = Tool.make('show_itinerary', {
	description:
		'The coming departures, each with its platform, how late it runs and what changed. Its view shows the next trip: the time left, then each train’s platform, coach, seats and delay.',
	failure: RidesError,
	parameters: Tool.EmptyParams,
	success: Coming
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itineraryTools = viewed(showItinerary, {title: 'Itinerary'})

// Each coming leg with what moved from the plan as booked: the board's own, so the model reads the platform and lateness in the words the screens show.
export function legsOf(rides: RideList, now: DateTime.Utc) {
	return pipe(
		itinerary(rides, now).ahead,
		Array.flatMap(day => Array.zipWith(day.legs, day.journey, (leg, ride) => ({leg, ride}))),
		Array.filter(found => !arrived(found.ride, now) && !afterArrival(found.ride, now)),
		Array.map(found => {
			const delay = delayOf(found.ride)
			const landing = landingDelayOf(found.ride)
			return {
				changes: Array.getSomes([
					troubleOf(found.ride, now),
					// Until it leaves, a fresh report's delay is told as `late`; after, `late` is how it lands.
					Option.liftPredicate(
						`Leaves ${spanOf(Duration.minutes(delay))} late`,
						() => !cancelledOf(found.ride) && delay >= 5 && !Option.contains(found.leg.late, delay)
					),
					Option.liftPredicate(
						`Leaves ${spanOf(Duration.minutes(-delay))} early`,
						() => !cancelledOf(found.ride) && delay <= -5
					),
					Option.liftPredicate(
						`Arrives ${spanOf(Duration.minutes(landing))} late`,
						() =>
							!cancelledOf(found.ride) &&
							!divertedOf(found.ride) &&
							landing >= 15 &&
							delay < 5 &&
							!Option.contains(found.leg.late, landing)
					),
					pipe(
						feederOf(found.ride, rides),
						Option.map(feeder => changeWords(feeder, found.ride)),
						Option.filter(Struct.get('tight')),
						Option.map(words => Array.join(Array.getSomes([Option.some(words.label), words.was]), ', '))
					)
				]),
				date: inZone(
					DateTime.makeZonedUnsafe(departureOf(found.ride), {timeZone: found.ride.from.timeZone}),
					'weekday'
				),
				departs: clockIn(departureOf(found.ride), found.ride.from.timeZone),
				late: found.leg.lateText,
				mode: found.ride.mode,
				platform: Option.map(found.leg.gate, post =>
					Option.match(post.previous, {
						onNone: () => `${post.label} ${post.value}`,
						onSome: previous => postMove(post.label, previous, post.value)
					})
				),
				route: routeOf(found.ride)
			}
		})
	)
}

export const itineraryToolHandlers = itineraryTools.toLayer(
	Effect.map(Rides, rides =>
		itineraryTools.of({
			show_itinerary: () =>
				rides.list.pipe(
					Effect.zipWith(DateTime.now, legsOf),
					Effect.map(coming => ({coming}))
				),
			// The next trip alone: the time left and two lines per ride, read-only and without a code or a name.
			show_itinerary_view: Effect.fnUntraced(function* () {
				const now = yield* DateTime.now
				const board = itinerary(yield* rides.list, now)
				return yield* renderMcp(h => tripAnswer(h, nextRides(board, now)))
			})
		})
	)
)
