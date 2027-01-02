import {Array, DateTime, Duration, Function, Number, Option, Order, Result, String, pipe} from 'effect'

import {divertedOf, stillBoardable, timelineOf} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Ride, RideList} from '#rides/contract.ts'
import {
	arrivalOf,
	byBooked,
	byDeparture,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	samePlace
} from '#rides/shared.ts'

const CONNECTION_LIMIT = Duration.hours(12)

// A ride goes on from the one before it when it leaves within twelve hours of that arrival, from the same place or city, or elsewhere on the same local day, the ground between them crossed on the way. A replacement leaving from a diverted ride's own origin starts a journey of its own.
function goesOn(last: Ride, next: Ride) {
	const wait = DateTime.distance(last.arrives, next.departs)
	return (
		!cancelledOf(last) &&
		!(divertedOf(last) && samePlace(last.from, next.from)) &&
		Duration.between(wait, {maximum: CONNECTION_LIMIT, minimum: Duration.zero}) &&
		(samePlace(last.to, next.from) ||
			String.toUpperCase(cityOf(last.to)) === String.toUpperCase(cityOf(next.from)) ||
			daysBetween(last.arrives, last.to.timeZone, next.departs, next.from.timeZone) === 0)
	)
}

// Whether a ride was cancelled or diverted while another running one was under way, as when a replacement train is taken: it was never next on that day.
function besides(ride: Ride, rides: RideList) {
	return (
		(cancelledOf(ride) || divertedOf(ride)) &&
		Array.some(
			rides,
			other =>
				!cancelledOf(other) &&
				!divertedOf(other) &&
				DateTime.isLessThanOrEqualTo(other.departs, ride.departs) &&
				DateTime.isLessThan(ride.departs, other.arrives)
		)
	)
}

// The travel days, soonest first, each whole. One traveller takes one ride at a time, so a day is a run of rides in the order they leave.
export const journeysOf = Function.memoize((rides: RideList) => {
	const [apart, run] = pipe(
		rides,
		Array.sort(byBooked),
		Array.partition(ride => (besides(ride, rides) ? Result.succeed(ride) : Result.fail(ride)))
	)
	const alone: readonly Journey[] = Array.map(apart, Array.of)
	if (!Array.isArrayNonEmpty(run)) return alone
	return pipe(
		Array.chop(run, left =>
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
		Array.sortWith(day => day[0], Order.combine(byDeparture, byBooked))
	)
})

// The ride before this one on its day.
export function feederOf(ride: Ride, rides: RideList) {
	return pipe(
		journeysOf(rides),
		Array.findFirst(day => Array.some(day, leg => leg.id === ride.id)),
		Option.flatMap(day => Array.findLast(day, leg => byBooked(leg, ride) < 0))
	)
}

// One ride's timeline step within its journey among `rides`.
export function stepIn(ride: Ride, rides: RideList, now: DateTime.Utc) {
	return pipe(
		journeysOf(rides),
		Array.findFirst(day => Array.some(day, leg => leg.id === ride.id)),
		Option.flatMap(day => Array.findFirst(timelineOf(day, now).steps, step => step.ride.id === ride.id))
	)
}

// Whether a ride can still take the traveller where it goes, or was.
function runs(step: Step, now: DateTime.Utc) {
	return (
		stillBoardable(step.ride, now) ||
		!(step.phase === 'cancelled' || step.phase === 'diverted' || step.phase === 'missed')
	)
}

// Whether a ride that will not run (or was missed) is no longer next: it would have arrived by now, or one that runs and leaves before that took its place, also once that one arrived. The ride before it never does: as booked it ends first, however late it is.
export function gaveWay(ride: Ride, rides: RideList, now: DateTime.Utc) {
	const steps = Array.flatMap(journeysOf(rides), day => timelineOf(day, now).steps)
	if (
		runs(
			pipe(
				steps,
				Array.findFirst(step => step.ride.id === ride.id),
				Option.getOrElse(() => timelineOf([ride], now).active)
			),
			now
		)
	) {
		return false
	}
	if (DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))) return true
	return Array.some(
		steps,
		other =>
			other.ride.id !== ride.id &&
			runs(other, now) &&
			DateTime.isGreaterThan(other.ride.arrives, ride.departs) &&
			DateTime.isLessThan(departureOf(other.ride), arrivalOf(ride))
	)
}
