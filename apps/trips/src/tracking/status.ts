import {Array, DateTime, Duration, Equal, Function, Option, Order, Result, String, pipe} from 'effect'

import type {FaFlight, FaFlights} from './contract.ts'

import type {Flight, FlightTracking, PlaceCode} from '#flights/contract.ts'
import {checkEvery, isBooked} from '#flights/shared.ts'

const PHASE_ORDER = {
	airborne: 2,
	arrived: 4,
	cancelled: 5,
	departed: 1,
	diverted: 5,
	landed: 3,
	scheduled: 0
} satisfies Record<FlightTracking['state'], number>

function text(value: Option.Option<string>) {
	return pipe(value, Option.map(String.trim), Option.filter(String.isNonEmpty))
}

function nearest(matches: readonly FaFlight[], flight: Flight) {
	return pipe(
		matches,
		Array.filterMap(candidate =>
			pipe(
				candidate.scheduled_out,
				Option.map(out => Duration.abs(DateTime.distance(out, flight.departs))),
				Option.filter(gap => Duration.isLessThan(gap, Duration.hours(12))),
				Option.match({onNone: () => Result.failVoid, onSome: gap => Result.succeed({candidate, gap})})
			)
		),
		Array.sort(Order.mapInput(Duration.Order, (found: {gap: Duration.Duration}) => found.gap)),
		ranked =>
			pipe(
				ranked,
				Array.head,
				Option.filter(
					best =>
						!Array.some(
							ranked,
							other =>
								Duration.Equivalence(other.gap, best.gap) &&
								other.candidate.fa_flight_id !== best.candidate.fa_flight_id
						)
				)
			),
		Option.map(found => found.candidate)
	)
}

function matchesAirport(
	booked: Option.Option<PlaceCode>,
	airport: FaFlight['origin'],
	options: {readonly unknown: boolean}
) {
	return pipe(
		airport,
		Option.flatMap(place => place.code_iata),
		Option.match({onNone: Function.constant(options.unknown), onSome: code => Option.contains(booked, code)})
	)
}

// A known operation can divert; a new match must prove both ends of the booked route.
export function pickFlight(flights: FaFlights['flights'], flight: Flight) {
	return Option.orElse(
		nearest(
			Array.filter(
				flights,
				candidate =>
					Option.exists(flight.live, live => Option.contains(live.providerId, candidate.fa_flight_id)) &&
					matchesAirport(flight.from.code, candidate.origin, {unknown: true}) &&
					(candidate.diverted || matchesAirport(flight.to.code, candidate.destination, {unknown: true}))
			),
			flight
		),
		() =>
			nearest(
				Array.filter(
					flights,
					candidate =>
						matchesAirport(flight.from.code, candidate.origin, {unknown: false}) &&
						matchesAirport(flight.to.code, candidate.destination, {unknown: false})
				),
				flight
			)
	)
}

// FlightAware is asked for one designator around the booked departure, independently of the booked route.
export function designatorOf(flight: Flight) {
	return `${String.toUpperCase(String.trim(flight.airlineCode))}${flight.number}`
}

export function lookupKey(flight: Flight) {
	return `${designatorOf(flight)}|${DateTime.toEpochMillis(flight.departs)}`
}

// A report or another passenger on the same booking cannot wake tracking. A new route, time or booking can.
export function trackingIdentity(flight: Flight) {
	return Array.join(
		[
			flight.id,
			lookupKey(flight),
			Option.getOrElse(flight.from.code, Function.constant('')),
			Option.getOrElse(flight.to.code, Function.constant('')),
			`${DateTime.toEpochMillis(flight.arrives)}`,
			`${Array.isReadonlyArrayEmpty(flight.travellers) || Array.some(flight.travellers, isBooked)}`
		],
		'|'
	)
}

// The stored row of a checked flight, while it is still the flight as it was checked, with nothing written since, and due for a check.
export function unchangedAt(at: DateTime.Utc) {
	return (flight: Flight, row: Option.Option<Flight>) =>
		Option.filter(
			row,
			found =>
				trackingIdentity(found) === trackingIdentity(flight) &&
				Equal.equals(found.live, flight.live) &&
				Option.isSome(checkEvery(found, at))
		)
}

// The provider's report a stored flight takes from one answer, beside the flight.
export function reportOf(answers: FaFlights['flights']) {
	return (item: Flight) => Option.map(pickFlight(answers, item), found => ({found, item}))
}

export function flightTracking(answer: FaFlight, checkedAt: DateTime.Utc, last: Option.Option<FlightTracking>) {
	const state = pipe(
		[
			['cancelled', answer.cancelled],
			['diverted', answer.diverted],
			['arrived', Option.isSome(answer.actual_in)],
			['landed', Option.isSome(answer.actual_on)],
			['airborne', Option.isSome(answer.actual_off)],
			['departed', Option.isSome(answer.actual_out)]
		] as const,
		Array.findFirst(entry => entry[1]),
		Option.match({onNone: Function.constant('scheduled' as const), onSome: entry => entry[0]})
	)
	const prior = Option.getOrUndefined(last)
	if (prior !== undefined && DateTime.isGreaterThanOrEqualTo(prior.checkedAt, checkedAt)) return prior
	const same = Option.filter(last, previous => Option.contains(previous.providerId, answer.fa_flight_id))
	// The provider can return an earlier snapshot of the same operation. It is not a newer observation.
	if (prior !== undefined && Option.isSome(same) && PHASE_ORDER[state] < PHASE_ORDER[prior.state]) return prior
	const gate = text(answer.gate_origin)
	return {
		aircraft: text(answer.aircraft_type),
		arrivalActual: Option.orElse(answer.actual_in, () => answer.actual_on),
		arrivalEstimated: answer.estimated_in,
		checkedAt,
		departureActual: Option.orElse(answer.actual_out, () => Option.flatMap(same, previous => previous.departureActual)),
		departureEstimated: answer.estimated_out,
		departureGate: gate,
		departureTerminal: text(answer.terminal_origin),
		previousGate: Option.flatMap(gate, current =>
			pipe(
				Option.flatMap(last, previous => previous.departureGate),
				Option.filter(before => before !== current),
				Option.orElse(() =>
					pipe(
						last,
						Option.flatMap(previous => previous.previousGate),
						Option.filter(() => prior !== undefined && Option.contains(prior.departureGate, current))
					)
				)
			)
		),
		providerId: Option.some(answer.fa_flight_id),
		state,
		stops: Option.none(),
		takeoffActual: Option.orElse(answer.actual_off, () => Option.flatMap(same, previous => previous.takeoffActual))
	} satisfies FlightTracking
}

export function isDue(flight: Flight, now: DateTime.Utc, attemptedAt: Option.Option<DateTime.Utc>) {
	return Option.exists(checkEvery(flight, now), every =>
		Array.match(Array.getSomes([Option.map(flight.live, live => live.checkedAt), attemptedAt]), {
			onEmpty: Function.constTrue,
			onNonEmpty: times =>
				pipe(Array.max(times, DateTime.Order), DateTime.distance(now), Duration.isGreaterThanOrEqualTo(every))
		})
	)
}
