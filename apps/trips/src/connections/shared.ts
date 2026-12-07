import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Function,
	MutableHashSet,
	MutableList,
	HashMap,
	Option,
	Order,
	Result,
	String,
	pipe
} from 'effect'

import type {Flight, FlightId, FlightList, Place} from '#flights/contract.ts'
import {
	afterArrival,
	airborneReportExpired,
	arrivalOf,
	byDeparture,
	cancelledOf,
	cityOf,
	departureOf,
	HOUR,
	daysBetween,
	localDate
} from '#flights/shared.ts'
import {currentLegIndexOf, legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const SHORT_MONTH = new Intl.DateTimeFormat('en-GB', {month: 'short', timeZone: 'UTC'})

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
		Array.mapAccum({fresh: Array.empty<Flight>(), waiting: Array.empty<Flight>()}, (held, event) => {
			if (event.landing) {
				return [
					{fresh: Array.append(held.fresh, event.flight), waiting: Array.append(held.waiting, event.flight)},
					Option.none<Connection>()
				] as const
			}
			const at = event.at
			function near(last: Flight) {
				return pipe(last.arrives, DateTime.distance(at), Duration.isLessThanOrEqualTo(CONNECTION_LIMIT))
			}
			// Any departure ends the ground after the arrivals before it.
			return pipe(
				Array.findLast(
					held.waiting,
					last => near(last) && Option.exists(last.to.code, code => Option.contains(event.flight.from.code, code))
				),
				Option.orElse(() =>
					Array.findLast(
						held.fresh,
						last => near(last) && daysBetween(last.arrives, last.to.timeZone, at, event.flight.from.timeZone) === 0
					)
				),
				Option.match({
					onNone: () => [{fresh: [], waiting: held.waiting}, Option.none<Connection>()] as const,
					onSome: last =>
						[
							{fresh: [], waiting: Array.filter(held.waiting, found => found.id !== last.id)},
							Option.some({feeder: last, onward: event.flight})
						] as const
				})
			)
		}),
		sweep => Array.getSomes(sweep[1])
	)
	const feeders = pipe(
		links,
		Array.map(link => [link.onward.id, link.feeder] as const),
		HashMap.fromIterable
	)
	const onward = pipe(
		links,
		Array.map(link => [link.feeder.id, link.onward] as const),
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
						Option.map(next, leg => [leg, HashMap.get(onward, leg.id)] as const)
					),
					flight
				) satisfies Journey
		)
	)
	return {
		byId: pipe(
			flights,
			Array.map(flight => [flight.id, flight] as const),
			HashMap.fromIterable
		),
		feeders,
		journeys,
		members: pipe(
			journeys,
			Array.flatMap(journey => Array.map(journey, leg => [leg.id, journey] as const)),
			HashMap.fromIterable
		),
		ordered
	}
}

const indexes = new WeakMap<FlightList, ReturnType<typeof indexFlights>>()

export function flightIndex(flights: FlightList) {
	const cached = indexes.get(flights)
	if (cached !== undefined) return cached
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
export function upcomingOf(flights: FlightList, now: DateTime.Utc) {
	return Array.filter(flightIndex(flights).ordered, flight => !afterArrival(flight, now, HOUR))
}

// Flights that landed in the last thirty days, latest first.
export function pastOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flightIndex(flights).ordered,
		Array.filter(
			flight =>
				afterArrival(flight, now, HOUR) &&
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

// Where a place counts as the same: its code, else its name.
function placeOf(place: Place) {
	return Option.getOrElse(place.code, () => place.name)
}

function dayOf(at: DateTime.Utc) {
	return `${DateTime.toParts(at).day}`
}

// The coming flights as trips, soonest first, each with the name and dates it is told by; a connection follows the change to it, found among every flight saved so it keeps its row across a date and after the flight before it left the list.
export function tripsOf(flights: FlightList, now: DateTime.Utc) {
	const seen = MutableHashSet.empty<FlightId>()

	const days = Array.filterMap(upcomingOf(flights, now), flight =>
		pipe(
			journeyOf(flights, flight),
			Option.filter(day => !MutableHashSet.has(seen, Array.headNonEmpty(day).id)),
			Option.map(day => {
				MutableHashSet.add(seen, Array.headNonEmpty(day).id)
				return Array.filter(day, leg => !afterArrival(leg, now, HOUR))
			}),
			Option.filter(Array.isArrayNonEmpty),
			Option.match({onNone: () => Result.failVoid, onSome: Result.succeed})
		)
	)

	// The coming flights split into trips: each runs until the flight that lands where its first one left from, or until two weeks pass before the next one leaves.
	const trips = MutableList.make<MutableList.MutableList<Flight>>()
	Array.reduce(
		days,
		Option.none<{home: string; last: Flight; trip: MutableList.MutableList<Flight>}>(),
		(previous, day) => {
			const first = Array.headNonEmpty(day)
			const current = pipe(
				previous,
				Option.filter(
					found =>
						placeOf(found.last.to) !== found.home &&
						Duration.toDays(DateTime.distance(arrivalOf(found.last), departureOf(first))) < 14
				),
				Option.getOrElse(() => {
					const trip = MutableList.make<Flight>()
					MutableList.append(trips, trip)
					return {home: placeOf(first.from), last: first, trip}
				})
			)
			MutableList.appendAll(current.trip, day)
			return Option.some({...current, last: Array.lastNonEmpty(day)})
		}
	)
	return Array.map(
		pipe(MutableList.toArray(trips), Array.map(MutableList.toArray), Array.filter(Array.isArrayNonEmpty)),
		trip => {
			const last = Array.lastNonEmpty(trip)
			const first = Array.headNonEmpty(trip)
			// "4–16 Dec", "28 Nov – 3 Dec" or "4 Dec": the local dates of the first departure and the last landing.
			const start = localDate(departureOf(first), first.from.timeZone)
			const end = localDate(arrivalOf(last), last.to.timeZone)
			return {
				// A trip is named for where it ends, or for where the stay is longest when it comes back home.
				name: `${
					placeOf(last.to) === placeOf(first.from)
						? pipe(
								trip,
								Array.filterMap((flight, index) =>
									pipe(
										trip,
										Array.get(index + 1),
										Option.match({
											onNone: () => Result.failVoid,
											onSome: next =>
												Result.succeed({
													place: flight.to,
													stay: DateTime.distance(arrivalOf(flight), departureOf(next))
												})
										})
									)
								),
								Array.sort(Order.mapInput(Duration.Order, (found: {stay: Duration.Duration}) => found.stay)),
								Array.last,
								Option.match({onNone: () => cityOf(last.to), onSome: found => cityOf(found.place)})
							)
						: cityOf(last.to)
				} · ${Boolean.match(DateTime.toEpochMillis(start) === DateTime.toEpochMillis(end), {onFalse: () => Boolean.match(DateTime.toParts(start).year === DateTime.toParts(end).year && DateTime.formatIntl(start, SHORT_MONTH) === DateTime.formatIntl(end, SHORT_MONTH), {onFalse: () => `${dayOf(start)} ${DateTime.formatIntl(start, SHORT_MONTH)} – ${dayOf(end)} ${DateTime.formatIntl(end, SHORT_MONTH)}`, onTrue: () => `${dayOf(start)}–${dayOf(end)} ${DateTime.formatIntl(end, SHORT_MONTH)}`}), onTrue: () => `${dayOf(start)} ${DateTime.formatIntl(start, SHORT_MONTH)}`})}`,
				rows: Array.map(trip, flight => ({feeder: feederOf(flight, flights), flight}))
			}
		}
	)
}

// The next current flight's whole day, so a connection still has the flight before it.
export function nextJourney(flights: FlightList, now: DateTime.Utc) {
	const coming = upcomingOf(flights, now)
	const first = coming[0]
	if (first === undefined) return Option.none<Journey>()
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
