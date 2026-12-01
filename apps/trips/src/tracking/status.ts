import {Array, DateTime, Duration, Function, Number, Option, Order, Result, String, pipe} from 'effect'

import type {FaFlight, FaFlights} from './contract.ts'

import type {Flight, FlightTracking, PlaceCode} from '#flights/contract.ts'
import {bookedOf, checkEvery} from '#flights/shared.ts'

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

function matchesAirport(booked: Option.Option<PlaceCode>, airport: FaFlight['origin'], unknown: boolean) {
	return pipe(
		airport,
		Option.flatMap(place => place.code_iata),
		Option.match({onNone: Function.constant(unknown), onSome: code => Option.contains(booked, code)})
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
					matchesAirport(flight.from.code, candidate.origin, true) &&
					(candidate.diverted || matchesAirport(flight.to.code, candidate.destination, true))
			),
			flight
		),
		() =>
			nearest(
				Array.filter(
					flights,
					candidate =>
						matchesAirport(flight.from.code, candidate.origin, false) &&
						matchesAirport(flight.to.code, candidate.destination, false)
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
			`${Array.isReadonlyArrayEmpty(flight.travellers) || bookedOf(flight)}`
		],
		'|'
	)
}

function flightState(answer: FaFlight) {
	if (answer.cancelled) return 'cancelled'
	if (answer.diverted) return 'diverted'
	if (Option.isSome(answer.actual_in)) return 'arrived'
	if (Option.isSome(answer.actual_on)) return 'landed'
	if (Option.isSome(answer.actual_off)) return 'airborne'
	if (Option.isSome(answer.actual_out)) return 'departed'
	return 'scheduled'
}

// How late an operation lands against its schedule, to the minute.
export function lateness(answer: FaFlight) {
	return Option.map(
		Option.all({lands: Option.orElse(answer.actual_in, () => answer.estimated_in), scheduled: answer.scheduled_in}),
		times => Duration.minutes(Number.round(Duration.toMinutes(DateTime.distance(times.scheduled, times.lands)), 0))
	)
}

// The plane flying in is asked about only while this flight is still on the ground fifteen minutes or more behind its booked time, since only a delay needs its cause.
export function inboundOf(answer: FaFlight, flight: Flight) {
	return Option.filter(
		answer.inbound_fa_flight_id,
		() =>
			flightState(answer) === 'scheduled' &&
			Option.exists(answer.estimated_out, out =>
				pipe(flight.departs, DateTime.distance(out), Duration.isGreaterThanOrEqualTo(Duration.minutes(15)))
			)
	)
}

export function flightTracking(
	answer: FaFlight,
	checkedAt: DateTime.Utc,
	last: Option.Option<FlightTracking>,
	inboundDelay: Option.Option<Duration.Duration> = Option.none()
) {
	const state = flightState(answer)
	const prior = Option.getOrUndefined(last)
	if (prior !== undefined && DateTime.isGreaterThanOrEqualTo(prior.checkedAt, checkedAt)) return prior
	const same = Option.filter(last, previous => Option.contains(previous.providerId, answer.fa_flight_id))
	// The provider can return an earlier snapshot of the same operation. It is not a newer observation.
	if (prior !== undefined && Option.isSome(same) && PHASE_ORDER[state] < PHASE_ORDER[prior.state]) return prior
	const gate = text(answer.gate_origin)
	const tracking: FlightTracking = {
		aircraft: text(answer.aircraft_type),
		arrivalActual: Option.orElse(answer.actual_in, () => answer.actual_on),
		arrivalEstimated: answer.estimated_in,
		checkedAt,
		departureActual: Option.orElse(answer.actual_out, () => Option.flatMap(same, previous => previous.departureActual)),
		departureEstimated: answer.estimated_out,
		departureGate: gate,
		departureTerminal: text(answer.terminal_origin),
		inboundDelay,
		previousGate: Option.flatMap(gate, current =>
			pipe(
				Option.flatMap(last, previous => previous.departureGate),
				Option.filter(before => before !== current),
				Option.orElse(() =>
					pipe(
						last,
						Option.flatMap(previous => previous.previousGate),
						Option.filter(() => Option.exists(last, previous => Option.contains(previous.departureGate, current)))
					)
				)
			)
		),
		providerId: Option.some(answer.fa_flight_id),
		state,
		takeoffActual: Option.orElse(answer.actual_off, () => Option.flatMap(same, previous => previous.takeoffActual))
	}
	return tracking
}

// Whether `wait` passed since the later of the saved report and the last attempt: an attempt counts answered or not, so a failing provider is asked on the same schedule, and the report counts after a restart, which forgets the attempts.
function waited(flight: Flight, now: DateTime.Utc, attemptedAt: Option.Option<DateTime.Utc>, wait: Duration.Duration) {
	return Array.match(Array.getSomes([Option.map(flight.live, live => live.checkedAt), attemptedAt]), {
		onEmpty: Function.constTrue,
		onNonEmpty: times =>
			pipe(Array.max(times, DateTime.Order), DateTime.distance(now), Duration.isGreaterThanOrEqualTo(wait))
	})
}

export function isDue(flight: Flight, now: DateTime.Utc, attemptedAt: Option.Option<DateTime.Utc>) {
	return Option.exists(checkEvery(flight, now), every => waited(flight, now, attemptedAt, every))
}
