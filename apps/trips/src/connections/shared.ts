import {
	Array,
	Chunk,
	DateTime,
	Duration,
	Function,
	MutableHashSet,
	HashMap,
	Option,
	Order,
	Predicate,
	Result,
	String,
	Tuple,
	pipe
} from 'effect'

import type {Flight, FlightId, FlightList} from '#flights/contract.ts'
import {
	afterArrival,
	airborneReportExpired,
	arrivalOf,
	byDeparture,
	cancelledOf,
	departureOf,
	daysBetween,
	samePlace,
	cityOf
} from '#flights/shared.ts'
import {currentLegIndexOf, legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const CONNECTION_LIMIT = Duration.hours(12)

const BY_EVENT = Order.combineAll<AirportEvent>([
	Order.mapInput(DateTime.Order, event => event.at),
	Order.mapInput(Order.Boolean, event => event.landing),
	Order.mapInput(String.Order, event => event.flight.id)
])

type AirportEvent = {at: DateTime.Utc; flight: Flight; landing: boolean}

type Connection = {feeder: Flight; onward: Flight}

const BY_FLIGHT = Order.combine(
	byDeparture,
	Order.mapInput(String.Order, (flight: Flight) => flight.id)
)

function indexFlights(flights: FlightList) {
	// At each booked departure the feeder is the latest unclaimed arrival before it at its own airport or station within twelve hours, else the latest arrival elsewhere earlier that local day with no departure since, the ground between them crossed on the way.
	const links = pipe(
		flights,
		Array.flatMap(flight => {
			const takesOff = {at: flight.departs, flight, landing: false} satisfies AirportEvent
			if (cancelledOf(flight) || !DateTime.isLessThan(flight.departs, flight.arrives)) return [takesOff]
			return [takesOff, {at: flight.arrives, flight, landing: true} satisfies AirportEvent]
		}),
		Array.sort(BY_EVENT),
		Array.mapAccum({fresh: Chunk.empty<Flight>(), waiting: Chunk.empty<Flight>()}, (held, event) => {
			if (event.landing) {
				return Tuple.make(
					{fresh: Chunk.append(held.fresh, event.flight), waiting: Chunk.append(held.waiting, event.flight)},
					Option.none<Connection>()
				)
			}
			const at = event.at
			function near(last: Flight) {
				return pipe(last.arrives, DateTime.distance(at), Duration.isLessThanOrEqualTo(CONNECTION_LIMIT))
			}
			// Any departure ends the ground after the arrivals before it.
			return pipe(
				Chunk.findLast(held.waiting, last => near(last) && samePlace(last.to, event.flight.from)),
				Option.orElse(() =>
					Chunk.findLast(
						held.fresh,
						last =>
							near(last) &&
							(daysBetween(last.arrives, last.to.timeZone, at, event.flight.from.timeZone) === 0 ||
								String.toUpperCase(cityOf(last.to)) === String.toUpperCase(cityOf(event.flight.from)))
					)
				),
				Option.match({
					onNone: () => Tuple.make({fresh: Chunk.empty<Flight>(), waiting: held.waiting}, Option.none<Connection>()),
					onSome: last =>
						Tuple.make(
							{fresh: Chunk.empty<Flight>(), waiting: Chunk.filter(held.waiting, found => found.id !== last.id)},
							Option.some({feeder: last, onward: event.flight})
						)
				})
			)
		}),
		sweep => Array.getSomes(sweep[1])
	)
	const feeders = pipe(
		links,
		Array.map(link => Tuple.make(link.onward.id, link.feeder)),
		HashMap.fromIterable
	)
	const onward = pipe(
		links,
		Array.map(link => Tuple.make(link.feeder.id, link.onward)),
		HashMap.fromIterable
	)
	const ordered = Array.sort(flights, BY_FLIGHT)
	const journeys = pipe(
		ordered,
		Array.filter(flight => !HashMap.has(feeders, flight.id)),
		Array.map(
			flight =>
				Array.prepend(
					Array.unfold(HashMap.get(onward, flight.id), next =>
						Option.map(next, leg => Tuple.make(leg, HashMap.get(onward, leg.id)))
					),
					flight
				) satisfies Journey
		)
	)
	return {
		byId: pipe(
			flights,
			Array.map(flight => Tuple.make(flight.id, flight)),
			HashMap.fromIterable
		),
		feeders,
		journeys,
		members: pipe(
			journeys,
			Array.flatMap(journey => Array.map(journey, leg => Tuple.make(leg.id, journey))),
			HashMap.fromIterable
		),
		ordered
	}
}

const indexes = new WeakMap<FlightList, ReturnType<typeof indexFlights>>()

export function flightIndex(flights: FlightList) {
	const cached = indexes.get(flights)
	if (Predicate.isNotUndefined(cached)) return cached
	const indexed = indexFlights(flights)
	indexes.set(flights, indexed)
	return indexed
}

export function feederOf(flight: Flight, flights: FlightList) {
	return HashMap.get(flightIndex(flights).feeders, flight.id)
}

export function journeyOf(flights: FlightList, flight: Flight) {
	return HashMap.get(flightIndex(flights).members, flight.id)
}

// Flights not yet an hour past their landing, soonest first.
function upcomingOf(flights: FlightList, now: DateTime.Utc) {
	return Array.filter(flightIndex(flights).ordered, flight => !afterArrival(flight, now))
}

// Flights that landed in the last thirty days, latest first.
export function pastOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flightIndex(flights).ordered,
		Array.filter(
			flight =>
				afterArrival(flight, now) &&
				DateTime.isGreaterThan(arrivalOf(flight), DateTime.subtractDuration(now, Duration.days(30)))
		),
		Array.reverse
	)
}

// "Monday 23 November", the date the flight leaves on where it leaves.
export function dateOf(flight: Flight) {
	return DateTime.format(departureOf(flight), {
		day: 'numeric',
		locale: 'en-GB',
		month: 'long',
		timeZone: flight.from.timeZone,
		weekday: 'long'
	})
}

// The coming flights, soonest day first, each day whole: a connection follows the change to it, found among every flight saved so it keeps its row across a date and after the flight before it left the list.
export function comingOf(flights: FlightList, now: DateTime.Utc) {
	const seen = MutableHashSet.empty<FlightId>()
	return Array.flatten(
		Array.filterMap(upcomingOf(flights, now), flight =>
			pipe(
				journeyOf(flights, flight),
				Option.filter(day => !MutableHashSet.has(seen, Array.headNonEmpty(day).id)),
				Option.map(day => {
					MutableHashSet.add(seen, Array.headNonEmpty(day).id)
					return Array.filter(day, leg => !afterArrival(leg, now))
				}),
				Option.filter(Array.isArrayNonEmpty),
				Option.match({onNone: () => Result.failVoid, onSome: Result.succeed})
			)
		)
	)
}

// The next current flight's whole day, so a connection still has the flight before it.
function nextJourney(flights: FlightList, now: DateTime.Utc) {
	const coming = upcomingOf(flights, now)
	const first = coming[0]
	if (Predicate.isUndefined(first)) return Option.none<Journey>()
	const journey = journeyOf(flights, first)
	if (
		!airborneReportExpired(first, now) &&
		!Option.exists(journey, day => airborneReportExpired(day[legIndexOf(day, now)] ?? first, now))
	) {
		return journey
	}
	return journeyOf(flights, coming[Option.getOrElse(currentLegIndexOf(coming, now), Function.constant(0))] ?? first)
}

// The flight under way or next, the one the board shows: the flight its day is at, so a landing hands the board to the connection. A cancelled flight never leads it; the next one still going does.
export function boardOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		nextJourney(flights, now),
		Option.flatMap(journey => Array.get(journey, legIndexOf(journey, now))),
		Option.filter(flight => !cancelledOf(flight)),
		Option.orElse(() => Array.findFirst(upcomingOf(flights, now), flight => !cancelledOf(flight)))
	)
}

// The flight a link opens: that one, or for the Live Activity's day link the flight the day is at.
export function openedFlight(flights: FlightList, target: {day: boolean; id: FlightId}, now: DateTime.Utc) {
	if (!target.day) return target.id
	return pipe(
		HashMap.get(flightIndex(flights).byId, target.id),
		Option.flatMap(flight => journeyOf(flights, flight)),
		Option.flatMap(journey => Array.get(journey, legIndexOf(journey, now))),
		Option.match({onNone: () => target.id, onSome: flight => flight.id})
	)
}
