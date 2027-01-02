import {Array, DateTime, Duration, Effect, Option, Schema, Struct, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {feederOf} from '#connections/shared.ts'
import {nextRides} from '#home/screen.ts'
import {tripAnswer} from '#home/web.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords, troubleOf} from '#itinerary/shared.ts'
import {CHECK_ARRIVAL, CHECK_DEPARTURE, boardsAt, delayOf, landingDelayOf} from '#journey/shared.ts'
import {RidesError, Mode} from '#rides/contract.ts'
import type {RideList} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'
import {afterArrival, arrivalClockOf, arrived, cancelledOf, clockFromDeparture, placeName} from '#rides/shared.ts'

// The tool's output schema is its contract with the client: a plain object, with no class definitions to resolve.
const Coming = Schema.Struct({
	coming: Schema.Array(
		Schema.Struct({
			arrives: Schema.OptionFromOptionalKey(Schema.String),
			boards: Schema.OptionFromOptionalKey(Schema.String),
			changes: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
			date: Schema.String,
			departs: Schema.String,
			// How late it leaves, or lands once it has left, while its report is fresh, as every surface words it.
			late: Schema.OptionFromOptionalKey(Schema.String),
			mode: Mode,
			number: Schema.String,
			// Where it is boarded once posted, with the move when it changed: `Platform 4 → 9`.
			platform: Schema.OptionFromOptionalKey(Schema.String),
			route: Schema.String
		})
	)
})

const showItinerary = Tool.make('show_itinerary', {
	description:
		'Coming rides only: service number, exact stops, platform, local departure, arrival and boarding when known, delay and changes. Day offsets are from departure. Coach and seats are only in the user’s picture.',
	failure: RidesError,
	parameters: Tool.EmptyParams,
	success: Coming
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itineraryTools = viewed(showItinerary, {title: 'Itinerary'})

// Each coming leg with what moved from the plan as booked: the board's own, so the model reads the platform and lateness in the words the screens show.
export function legsOf(rides: RideList, now: DateTime.Utc): typeof Coming.Type.coming {
	return pipe(
		itinerary(rides, now).ahead,
		Array.flatMap(Struct.get('legs')),
		Array.filter(leg => !arrived(leg.ride, now) && !afterArrival(leg.ride, now)),
		Array.map(leg => {
			const ride = leg.ride
			const delay = delayOf(ride)
			const landing = landingDelayOf(ride)
			const going = Option.isNone(leg.failed)
			const departure = cancelledOf(ride) ? ride.departs : leg.departsAt
			const changes = Array.getSomes([
				troubleOf(ride, now),
				Option.liftPredicate(CHECK_DEPARTURE, () => leg.still),
				Option.liftPredicate(CHECK_ARRIVAL, () => leg.arriving),
				// Until it leaves, a fresh report's delay is told as `late`; after, `late` is how it lands.
				Option.liftPredicate(
					`Leaves ${spanOf(Duration.minutes(delay))} late`,
					() => !cancelledOf(ride) && delay >= 5 && !Option.contains(leg.late, delay)
				),
				Option.liftPredicate(
					`Leaves ${spanOf(Duration.minutes(-delay))} early`,
					() => !cancelledOf(ride) && delay <= -5
				),
				Option.liftPredicate(
					`Arrives ${spanOf(Duration.minutes(landing))} late`,
					() => going && landing >= 15 && delay < 5 && !Option.contains(leg.late, landing)
				),
				pipe(
					feederOf(ride, rides),
					Option.map(feeder => changeWords(feeder, ride)),
					Option.filter(Struct.get('tight')),
					Option.map(words => Array.join(Array.getSomes([Option.some(words.label), words.was]), ', '))
				)
			])
			return {
				arrives: Option.liftPredicate(arrivalClockOf(ride), () => going),
				boards: going
					? Option.map(ride.boardingAt, () => clockFromDeparture(ride, boardsAt(ride), ride.from.timeZone))
					: Option.none(),
				changes: Option.liftPredicate(changes, Array.isArrayNonEmpty),
				date: inZone(DateTime.makeZonedUnsafe(departure, {timeZone: ride.from.timeZone}), 'weekday'),
				departs: clockIn(departure, ride.from.timeZone),
				late: leg.lateText,
				mode: ride.mode,
				number: leg.number,
				platform: Option.map(leg.gate, post =>
					Option.match(post.previous, {
						onNone: () => `${leg.post} ${post.value}`,
						onSome: previous => `${leg.post} ${previous} → ${post.value}`
					})
				),
				route: `${placeName(ride.from)} → ${placeName(ride.to)}`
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
