import type {Record} from 'effect'
import {Predicate, Array, DateTime, Duration, Function, Option, Result, String, Struct, Tuple, pipe} from 'effect'

import type {FaFlight, FaFlights} from './contract.ts'
import {followed} from './trains.ts'

import {RideTracking} from '#rides/contract.ts'
import type {Ride, PlaceCode} from '#rides/contract.ts'
import {checkEvery, isBooked} from '#rides/shared.ts'

const PHASE_ORDER = {
	airborne: 2,
	arrived: 4,
	cancelled: 5,
	departed: 1,
	diverted: 5,
	landed: 3,
	scheduled: 0
} satisfies Record<RideTracking['state'], number>

function nearest(matches: readonly FaFlight[], ride: Ride) {
	return pipe(
		matches,
		Array.filterMap(candidate =>
			pipe(
				candidate.scheduledOut,
				Option.map(out => Duration.abs(DateTime.distance(out, ride.departs))),
				Option.filter(gap => Duration.isLessThan(gap, Duration.hours(12))),
				Option.match({onNone: () => Result.failVoid, onSome: gap => Result.succeed({candidate, gap})})
			)
		),
		Array.sortWith(Struct.get('gap'), Duration.Order),
		ranked =>
			pipe(
				ranked,
				Array.head,
				Option.filter(
					best =>
						!Array.some(
							ranked,
							other => Duration.Equivalence(other.gap, best.gap) && other.candidate.id !== best.candidate.id
						)
				)
			),
		Option.map(Struct.get('candidate'))
	)
}

function matchesAirport(
	booked: Option.Option<PlaceCode>,
	airport: FaFlight['origin'],
	options: {readonly unknown: boolean}
) {
	return pipe(
		airport,
		Option.flatMap(Struct.get('iata')),
		Option.match({onNone: Function.constant(options.unknown), onSome: code => Option.contains(booked, code)})
	)
}

// A known operation can divert; a new match must prove both ends of the booked route.
export function pickFlight(flights: FaFlights['flights'], ride: Ride) {
	return Option.orElse(
		nearest(
			Array.filter(
				flights,
				candidate =>
					Option.exists(ride.live, live => Option.contains(live.providerId, candidate.id)) &&
					matchesAirport(ride.from.code, candidate.origin, {unknown: true}) &&
					(candidate.diverted || matchesAirport(ride.to.code, candidate.destination, {unknown: true}))
			),
			ride
		),
		() =>
			nearest(
				Array.filter(
					flights,
					candidate =>
						matchesAirport(ride.from.code, candidate.origin, {unknown: false}) &&
						matchesAirport(ride.to.code, candidate.destination, {unknown: false})
				),
				ride
			)
	)
}

// FlightAware is asked for one designator around the booked departure, independently of the booked route.
export function designatorOf(ride: Ride) {
	return `${String.toUpperCase(String.trim(ride.airlineCode))}${ride.number}`
}

// Who reports on a ride.
export function providerOf(ride: Ride) {
	if (ride.mode === 'flight') return 'flightaware'
	return ride.airline === 'Italo' ? 'italo' : 'trenitalia'
}

// A report cannot wake tracking; a new operator, route, time or booking can.
export type TrackingIdentity = ReturnType<typeof trackingIdentity>
export function trackingIdentity(ride: Ride) {
	return Tuple.make(
		ride.id,
		providerOf(ride),
		designatorOf(ride),
		ride.departs,
		ride.from.code,
		ride.to.code,
		ride.arrives,
		isBooked(ride.reservation)
	)
}

export function flightTracking(answer: FaFlight, checkedAt: DateTime.Utc, last: Option.Option<RideTracking>) {
	const state = pipe(
		[
			['cancelled', answer.cancelled],
			['diverted', answer.diverted],
			['arrived', Option.isSome(answer.actualIn)],
			['landed', Option.isSome(answer.actualOn)],
			['airborne', Option.isSome(answer.actualOff)],
			['departed', Option.isSome(answer.actualOut)]
		] as const,
		Array.findFirst(entry => entry[1]),
		Option.match({onNone: Function.constant('scheduled' as const), onSome: entry => entry[0]})
	)
	const prior = Option.getOrUndefined(last)
	if (Predicate.isNotUndefined(prior) && DateTime.isGreaterThanOrEqualTo(prior.checkedAt, checkedAt)) return prior
	const same = Option.filter(last, previous => Option.contains(previous.providerId, answer.id))
	// The provider can return an earlier snapshot of the same operation. It is not a newer observation.
	if (Predicate.isNotUndefined(prior) && Option.isSome(same) && PHASE_ORDER[state] < PHASE_ORDER[prior.state]) {
		return prior
	}
	return RideTracking.make({
		arrivalActual: Option.orElse(answer.actualIn, () => answer.actualOn),
		arrivalEstimated: answer.estimatedIn,
		checkedAt,
		departureActual: Option.orElse(answer.actualOut, () => Option.flatMap(same, Struct.get('departureActual'))),
		departureEstimated: answer.estimatedOut,
		departureGate: answer.gate,
		departureTerminal: answer.terminal,
		previousGate: Option.flatMap(answer.gate, current =>
			pipe(
				Option.flatMap(last, Struct.get('departureGate')),
				Option.filter(before => before !== current),
				Option.orElse(() =>
					pipe(
						last,
						Option.flatMap(Struct.get('previousGate')),
						Option.filter(() => Predicate.isNotUndefined(prior) && Option.contains(prior.departureGate, current))
					)
				)
			)
		),
		providerId: Option.some(answer.id),
		state
	})
}

// How often a ride is asked about now. The operators cost nothing, so a train has one pace on its travel day.
function paceOf(ride: Ride, now: DateTime.Utc) {
	if (ride.mode === 'train') return Option.liftPredicate(Duration.minutes(2), () => followed(ride, now))
	return checkEvery(ride, now)
}

export function isDue(ride: Ride, now: DateTime.Utc, attemptedAt: Option.Option<DateTime.Utc>) {
	return Option.exists(paceOf(ride, now), every =>
		Array.match(Array.getSomes([Option.map(ride.live, Struct.get('checkedAt')), attemptedAt]), {
			onEmpty: Function.constTrue,
			onNonEmpty: times =>
				pipe(Array.max(times, DateTime.Order), DateTime.distance(now), Duration.isGreaterThanOrEqualTo(every))
		})
	)
}
