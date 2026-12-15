import {
	Predicate,
	Array,
	DateTime,
	Duration,
	Equal,
	Function,
	Option,
	Record,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import type {FaFlight, FaFlights} from './contract.ts'

import {FlightTracking} from '#flights/contract.ts'
import type {Flight, PlaceCode} from '#flights/contract.ts'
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

function nearest(matches: readonly FaFlight[], flight: Flight) {
	return pipe(
		matches,
		Array.filterMap(candidate =>
			pipe(
				candidate.scheduledOut,
				Option.map(out => Duration.abs(DateTime.distance(out, flight.departs))),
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
export function pickFlight(flights: FaFlights['flights'], flight: Flight) {
	return Option.orElse(
		nearest(
			Array.filter(
				flights,
				candidate =>
					Option.exists(flight.live, live => Option.contains(live.providerId, candidate.id)) &&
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

export type LookupKey = ReturnType<typeof lookupKey>
function lookupKey(flight: Flight) {
	return Tuple.make(designatorOf(flight), flight.departs)
}

// A report or another passenger on the same booking cannot wake tracking. A new route, time or booking can.
export function lookupGroups(flights: readonly Flight[]) {
	return pipe(
		flights,
		Array.map(lookupKey),
		Array.dedupe,
		Array.filterMap(key =>
			pipe(
				flights,
				Array.filter(flight => Equal.equals(lookupKey(flight), key)),
				Array.match({onEmpty: () => Result.failVoid, onNonEmpty: group => Result.succeed(Tuple.make(key, group))})
			)
		)
	)
}

export type TrackingIdentity = ReturnType<typeof trackingIdentity>
export function trackingIdentity(flight: Flight) {
	return [
		flight.id,
		...lookupKey(flight),
		flight.from.code,
		flight.to.code,
		flight.arrives,
		Array.isReadonlyArrayEmpty(flight.travellers) || Array.some(flight.travellers, isBooked)
	] as const
}

// The stored row of a checked flight, while it is still the flight as it was checked, with nothing written since, and due for a check.
export function unchangedAt(at: DateTime.Utc) {
	return (flight: Flight, row: Option.Option<Flight>) =>
		Option.filter(
			row,
			found =>
				Equal.equals(trackingIdentity(found), trackingIdentity(flight)) &&
				Equal.equals(found.live, flight.live) &&
				Option.isSome(checkEvery(found, at))
		)
}

// The group's flights still stored as they were, from the rows read in one query.
export function unchangedIn(group: readonly Flight[], found: Readonly<Record<string, Flight>>, at: DateTime.Utc) {
	return Array.getSomes(
		Array.zipWith(
			group,
			Array.map(group, flight => Record.get(found, flight.id)),
			unchangedAt(at)
		)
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
	return FlightTracking.make({
		aircraft: answer.aircraft,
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
		state,
		takeoffActual: Option.orElse(answer.actualOff, () => Option.flatMap(same, Struct.get('takeoffActual')))
	})
}

export function isDue(flight: Flight, now: DateTime.Utc, attemptedAt: Option.Option<DateTime.Utc>) {
	return Option.exists(checkEvery(flight, now), every =>
		Array.match(Array.getSomes([Option.map(flight.live, Struct.get('checkedAt')), attemptedAt]), {
			onEmpty: Function.constTrue,
			onNonEmpty: times =>
				pipe(Array.max(times, DateTime.Order), DateTime.distance(now), Duration.isGreaterThanOrEqualTo(every))
		})
	)
}
