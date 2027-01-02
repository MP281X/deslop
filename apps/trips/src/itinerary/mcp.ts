import {Array, DateTime, Duration, Effect, Function, Option, Schema, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {nextRides} from '#home/screen.ts'
import {tripAnswer} from '#home/web.ts'
import {itinerary} from '#itinerary/screen.ts'
import {troubleOf} from '#itinerary/shared.ts'
import {CHECK_ARRIVAL, CHECK_DEPARTURE, boardsAt, delayOf, landingDelayOf} from '#journey/shared.ts'
import {RidesError, Mode} from '#rides/contract.ts'
import type {RideList} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'
import {afterArrival, arrivalClockOf, cancelledOf, clockFromDeparture, placeName} from '#rides/shared.ts'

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
			// The wait onto the next ride on this journey, from live times: station, length (or Check connection / Connection cancelled), and next platform once known.
			onward: Schema.OptionFromOptionalKey(
				Schema.Struct({
					next: Schema.String,
					platform: Schema.OptionFromOptionalKey(Schema.String),
					station: Schema.String,
					status: Schema.Literals(['ok', 'tight', 'missed', 'cancelled']),
					wait: Schema.String,
					was: Schema.OptionFromOptionalKey(Schema.String)
				})
			),
			// Where it is boarded once posted, with the move when it changed: `Platform 4 → 9`.
			platform: Schema.OptionFromOptionalKey(Schema.String),
			route: Schema.String
		})
	)
})

const showItinerary = Tool.make('show_itinerary', {
	description:
		'Coming rides and the waits between them: service number, exact stops, platform, local departure, arrival and boarding when known, delay, onward connection wait/platform and changes. Day offsets are from departure. Coach and seats are only in the user’s picture.',
	failure: RidesError,
	parameters: Tool.EmptyParams,
	success: Coming
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itineraryTools = Toolkit.make(viewed(showItinerary, {title: 'Itinerary'}))

function platformWords(
	post: string,
	gate: Option.Option<{readonly previous: Option.Option<string>; readonly value: string}>
) {
	return Option.map(gate, found =>
		Option.match(found.previous, {
			onNone: () => `${post} ${found.value}`,
			onSome: previous => `${post} ${previous} → ${found.value}`
		})
	)
}

// Each coming leg with what moved from the plan as booked and the wait onto the next leg: the timeline's own, so the model reads the same waits, platforms and status every screen shows.
export function legsOf(rides: RideList, now: DateTime.Utc): typeof Coming.Type.coming {
	return pipe(
		itinerary(rides, now).standing,
		Array.filter(leg => !leg.past && !afterArrival(leg.ride, now)),
		Array.map(leg => {
			const ride = leg.ride
			const delay = delayOf(ride)
			const landing = landingDelayOf(ride)
			const going = Option.isNone(leg.failed)
			const departure = cancelledOf(ride) ? ride.departs : leg.departsAt
			const incomingChange = pipe(
				leg.incoming,
				Option.filter(change => change.status === 'tight' || (change.status === 'missed' && leg.missed)),
				Option.map(change => Array.join(Array.getSomes([Option.some(change.text), change.was]), ', '))
			)
			// Avoid duplicating Check connection or Check departure when incomingChange already says it with `was ...`.
			const changes = Array.getSomes([
				Option.filter(
					troubleOf(ride, now, {step: leg.step}),
					text =>
						!(
							leg.missed &&
							Option.isSome(incomingChange) &&
							text === Option.getOrElse(leg.failed, Function.constant(''))
						)
				),
				Option.liftPredicate(
					CHECK_DEPARTURE,
					() => leg.still && !Option.exists(leg.incoming, change => change.text === CHECK_DEPARTURE)
				),
				Option.liftPredicate(CHECK_ARRIVAL, () => leg.arriving),
				// Until it leaves, a fresh report's delay is told as `late`; after, `late` is how it lands.
				Option.liftPredicate(
					`Leaves ${spanOf(Duration.minutes(delay))} late`,
					() => !cancelledOf(ride) && !leg.missed && delay >= 5 && !Option.contains(leg.late, delay)
				),
				Option.liftPredicate(
					`Leaves ${spanOf(Duration.minutes(-delay))} early`,
					() => !cancelledOf(ride) && !leg.missed && delay <= -5
				),
				Option.liftPredicate(
					`Arrives ${spanOf(Duration.minutes(landing))} late`,
					() => going && landing >= 15 && delay < 5 && !Option.contains(leg.late, landing)
				),
				incomingChange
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
				onward: Option.map(leg.onward, onward => ({
					next: onward.next.number,
					platform: platformWords(onward.next.post, onward.next.gate),
					station: onward.elsewhere ? `${onward.station} → ${onward.toStation}` : onward.station,
					status: onward.status,
					wait: onward.shortText,
					was: onward.was
				})),
				platform: platformWords(leg.post, leg.gate),
				route: `${placeName(ride.from)} → ${placeName(ride.to)}`
			}
		})
	)
}

export const itineraryToolHandlers = itineraryTools.toLayer(
	Effect.map(Rides, rides =>
		itineraryTools.of({
			show_itinerary: Effect.fnUntraced(function* () {
				const list = yield* rides.list
				const now = yield* DateTime.now
				const board = itinerary(list, now)
				// The next trip alone: the time left and two lines per ride, read-only and without a code or a name.
				yield* renderMcp(h =>
					tripAnswer(h, nextRides(board, now), {anyPast: Array.isReadonlyArrayNonEmpty(board.behind)})
				)
				return {coming: legsOf(list, now)}
			})
		})
	)
)
