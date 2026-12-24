import {Array, DateTime, Duration, Function, Number, Option, Order, Result, String, pipe} from 'effect'

import type {Flight, FlightId, FlightList} from '#flights/contract.ts'
import {afterArrival, arrivalOf, byDeparture, cancelledOf, cityOf, daysBetween, samePlace} from '#flights/shared.ts'
import type {Journey} from '#journey/shared.ts'

const CONNECTION_LIMIT = Duration.hours(12)

const BY_BOOKED = pipe(
	DateTime.Order,
	Order.mapInput((flight: Flight) => flight.departs),
	Order.combine(Order.mapInput(String.Order, (flight: Flight) => flight.id))
)

// A ride goes on from the one before it when it leaves within twelve hours of that arrival, from the same place or city, or elsewhere on the same local day, the ground between them crossed on the way.
function goesOn(last: Flight, next: Flight) {
	const wait = DateTime.distance(last.arrives, next.departs)
	return (
		!cancelledOf(last) &&
		Duration.between(wait, {maximum: CONNECTION_LIMIT, minimum: Duration.zero}) &&
		(samePlace(last.to, next.from) ||
			String.toUpperCase(cityOf(last.to)) === String.toUpperCase(cityOf(next.from)) ||
			daysBetween(last.arrives, last.to.timeZone, next.departs, next.from.timeZone) === 0)
	)
}

// Whether a ride was cancelled while another one was under way, as when a later train is taken back: it was never next on that day.
function besides(ride: Flight, rides: FlightList) {
	return (
		cancelledOf(ride) &&
		Array.some(
			rides,
			other =>
				!cancelledOf(other) &&
				DateTime.isLessThanOrEqualTo(other.departs, ride.departs) &&
				DateTime.isLessThan(ride.departs, other.arrives)
		)
	)
}

// The travel days, soonest first, each whole. One traveller takes one ride at a time, so a day is a run of rides in the order they leave.
export const journeysOf = Function.memoize((flights: FlightList): readonly Journey[] => {
	const [apart, rides] = pipe(
		flights,
		Array.sort(BY_BOOKED),
		Array.partition(ride => (besides(ride, flights) ? Result.succeed(ride) : Result.fail(ride)))
	)
	const alone: readonly Journey[] = Array.map(apart, Array.of)
	if (!Array.isArrayNonEmpty(rides)) return alone
	return pipe(
		Array.chop(rides, left =>
			Array.splitAtNonEmpty(
				left,
				pipe(
					Array.zip(left, Array.drop(left, 1)),
					Array.findFirstIndex(pair => !goesOn(...pair)),
					Option.match({onNone: () => left.length, onSome: Number.increment})
				)
			)
		),
		Array.appendAll(alone),
		Array.sortWith(day => day[0], Order.combine(byDeparture, BY_BOOKED))
	)
})

export function journeyOf(flights: FlightList, id: FlightId) {
	return Array.findFirst(journeysOf(flights), day => Array.some(day, leg => leg.id === id))
}

// The ride before this one on its day.
export function feederOf(flight: Flight, flights: FlightList) {
	return Option.flatMap(journeyOf(flights, flight.id), day => Array.findLast(day, leg => BY_BOOKED(leg, flight) < 0))
}

// The days travelled whole, for thirty days after a landing.
export function pastOf(flights: FlightList, now: DateTime.Utc) {
	const since = DateTime.subtractDuration(now, Duration.days(30))
	return Array.filter(
		journeysOf(flights),
		day =>
			Array.every(day, leg => afterArrival(leg, now)) &&
			Array.some(day, leg => DateTime.isGreaterThan(arrivalOf(leg), since))
	)
}

// The coming rides, soonest first; one that landed an hour ago leaves the list and the rides after it stay.
export function comingOf(flights: FlightList, now: DateTime.Utc) {
	return Array.filter(Array.flatten(journeysOf(flights)), flight => !afterArrival(flight, now))
}
