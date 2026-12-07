import {Array, Boolean, DateTime, Duration, Function, Number, Option, Order, Record, Result, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {Flight, FlightList, FlightTracking, Place, Traveller, TravelTime} from './contract.ts'

// The trips offered for the way to an airport, in minutes.
const TRAVEL_CHOICES = [30, 35, 45, 60, 90, 120, 150, 180]

export const HOUR = Duration.hours(1)

export function isBooked(traveller: Traveller) {
	return traveller.status === 'confirmed'
}

// Whether any reservation on the flight still stands, whatever the provider reports.
export function bookedOf(flight: Pick<Flight, 'travellers'>) {
	return Array.some(flight.travellers, isBooked)
}

// Every reservation on the flight was cancelled, or the provider says the service will not run; alerts, the island and the phone all read this one answer.
export function cancelledOf(flight: Flight) {
	if (Array.isReadonlyArrayNonEmpty(flight.travellers) && !bookedOf(flight)) return true
	return Option.exists<FlightTracking>(flight.live, live => live.state === 'cancelled')
}

export function labelled(label: string, value: Option.Option<string>) {
	return Option.map(value, found => `${label} ${found}`)
}

export function line(parts: Option.Option<string>[]) {
	return Array.join(Array.getSomes(parts), ' · ')
}

// What the travellers still booked share, such as their seats, each told once: "14C, 14D".
export function travellersLine(flight: Flight, field: (traveller: Traveller) => Option.Option<string>) {
	return pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.filterMap(traveller =>
			Option.match(field(traveller), {onNone: () => Result.failVoid, onSome: Result.succeed})
		),
		Array.dedupe,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty)
	)
}

export function departureOf(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(live => Option.orElse(live.departureActual, () => live.departureEstimated)),
		Option.getOrElse(() => flight.departs)
	)
}

// At the airport an hour before the booked departure, at the station a quarter of an hour before; a delay never moves it, since an estimate can come back.
export function airportByOf(flight: Flight) {
	return DateTime.subtractDuration(
		flight.departs,
		Boolean.match(flight.mode === 'train', {onFalse: Function.constant(HOUR), onTrue: () => Duration.minutes(15)})
	)
}

// The trip from home to the airport the flight leaves from, as saved for that airport.
export function travelTo(flight: Flight, travel: readonly TravelTime[]) {
	return pipe(
		travel,
		Array.findFirst(saved => Option.contains(flight.from.code, saved.airport)),
		Option.map(saved => Duration.minutes(saved.minutes))
	)
}

// When to leave home for the airport, known once the trip there is saved.
export function leaveByOf(flight: Flight, travel: readonly TravelTime[]) {
	return Option.map(travelTo(flight, travel), trip => DateTime.subtractDuration(airportByOf(flight), trip))
}

export function arrivalOf(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(live => Option.orElse(live.arrivalActual, () => live.arrivalEstimated)),
		Option.getOrElse(() => flight.arrives)
	)
}

// The local date at a place, as midnight UTC of that date, so dates in different zones compare by the calendar.
export function localDate(at: DateTime.Utc, timeZone: string) {
	const parts = DateTime.toParts(DateTime.makeZonedUnsafe(at, {timeZone}))
	return DateTime.makeUnsafe({day: parts.day, month: parts.month, year: parts.year})
}

// The calendar days from one place's local date to another's, as a traveller counts them, whatever the hours between.
export function daysBetween(from: DateTime.Utc, fromZone: string, to: DateTime.Utc, toZone: string) {
	return Number.round(Duration.toDays(DateTime.distance(localDate(from, fromZone), localDate(to, toZone))), 0)
}

// The days a clock lands after or before the day it set out, as boarding passes print it: " +1", " −1" or nothing.
export function arrivalClockOf(flight: Flight) {
	const clock = clockIn(arrivalOf(flight), flight.to.timeZone)
	const days = daysBetween(departureOf(flight), flight.from.timeZone, arrivalOf(flight), flight.to.timeZone)
	if (days === 0) return clock
	if (days > 0) return `${clock} +${days}`
	return `${clock} −${-days}`
}

// Soonest first, live delays included.
export const byDeparture = Order.mapInput(DateTime.Order, departureOf)

// Where a leg is boarded once posted: a flight's gate, a train's platform.
export function postOf(flight: Flight) {
	return Boolean.match(flight.mode === 'train', {
		onFalse: Function.constant('Gate'),
		onTrue: Function.constant('Platform')
	})
}

// An imported number can already carry the airline's code: "BA178" stays, "178" becomes "BA 178".
export function titleOf(flight: Flight) {
	if (String.startsWith(flight.number, flight.airlineCode)) return flight.number
	return `${flight.airlineCode} ${flight.number}`
}

export function cityOf(place: Place) {
	return Option.getOrElse(place.city, () => place.name)
}

// "Rome → London", or the stations' names when both ends are in one city: "Milano Rogoredo → Milano Centrale".
export function routeOf(flight: Flight) {
	if (cityOf(flight.from) === cityOf(flight.to)) return `${flight.from.name} → ${flight.to.name}`
	return `${cityOf(flight.from)} → ${cityOf(flight.to)}`
}

// The two ends in short: a flight's airport codes, else its cities; a train's province codes while they tell its stations apart, else the stations' names.
export function endsOf(flight: Flight) {
	const codes = Option.all({from: flight.from.code, to: flight.to.code})
	if (flight.mode === 'train' && !Option.exists(codes, found => found.from !== found.to)) {
		return {from: flight.from.name, to: flight.to.name}
	}
	return {
		from: Option.getOrElse(flight.from.code, () => cityOf(flight.from)),
		to: Option.getOrElse(flight.to.code, () => cityOf(flight.to))
	}
}

// "MI → RM", "Milano Rogoredo → Milano Centrale".
export function shortRouteOf(flight: Flight) {
	const ends = endsOf(flight)
	return `${ends.from} → ${ends.to}`
}

// A field the newer ticket leaves out keeps what the older one printed.
export const HORIZON = Duration.hours(47)

const TRACKED = Duration.hours(46)

const CHECK_CUTS = {
	day: Duration.hours(24),
	near: Duration.hours(3),
	ready: Duration.minutes(90),
	sixHours: Duration.hours(6)
}

const AFTER_DEPARTURE = Duration.minutes(30)

const BEFORE_LANDING = Duration.minutes(45)

const AFTER_LANDING = Duration.minutes(15)

// In the air every quarter hour, and every five minutes from 45 minutes before the landing to a quarter hour after it.
function airbornePace(flight: Flight, now: DateTime.Utc) {
	const lands = arrivalOf(flight)
	if (
		DateTime.isGreaterThan(now, DateTime.subtractDuration(lands, BEFORE_LANDING)) &&
		DateTime.isLessThan(now, DateTime.addDuration(lands, AFTER_LANDING))
	) {
		return Duration.minutes(5)
	}
	return Duration.minutes(15)
}

// A flight it never reported landing is let go two hours after it was due.
function trackingEnded(flight: Flight, now: DateTime.Utc) {
	return DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(flight), Duration.hours(2)))
}

// The pace of checks by how far the flight is: sparse while little can change, every two minutes in the last 90 minutes until the gate is posted, and none once it landed; at most about a hundred lookups a flight against FlightAware's thousand a month.
export function checkEvery(flight: Flight, now: DateTime.Utc) {
	const state = Option.map(flight.live, live => live.state)
	if (
		cancelledOf(flight) ||
		Option.contains(state, 'diverted') ||
		Option.contains(state, 'landed') ||
		Option.contains(state, 'arrived')
	) {
		return Option.none<Duration.Duration>()
	}
	if (DateTime.isLessThan(now, DateTime.subtractDuration(flight.departs, TRACKED)) || trackingEnded(flight, now)) {
		return Option.none<Duration.Duration>()
	}
	// Half an hour past its departure time with no word of takeoff, a flight is paced as if in the air.
	if (
		Option.contains(state, 'airborne') ||
		DateTime.isGreaterThanOrEqualTo(now, DateTime.addDuration(departureOf(flight), AFTER_DEPARTURE))
	) {
		return Option.some(airbornePace(flight, now))
	}

	// On the ground the pace quickens at each cutover, inclusive: every two minutes only from 90 minutes out, while the gate is unknown and before the booked departure, then every five.
	const left = DateTime.distance(now, departureOf(flight))
	if (Duration.isGreaterThan(left, CHECK_CUTS.day)) return Option.some(Duration.hours(6))
	if (Duration.isGreaterThan(left, CHECK_CUTS.sixHours)) return Option.some(Duration.hours(3))
	if (Duration.isGreaterThan(left, CHECK_CUTS.near)) return Option.some(Duration.minutes(30))
	if (Duration.isGreaterThan(left, CHECK_CUTS.ready)) return Option.some(Duration.minutes(10))
	if (
		DateTime.isLessThan(now, flight.departs) &&
		!Option.exists(flight.live, live => Option.isSome(live.departureGate))
	) {
		return Option.some(Duration.minutes(2))
	}
	return Option.some(Duration.minutes(5))
}

function graceOf(every: Duration.Duration) {
	return pipe(every, Duration.times(2), Duration.sum(Duration.minutes(2)))
}

export function knownAirborne(flight: Flight) {
	return !cancelledOf(flight) && Option.exists(flight.live, live => live.state === 'airborne')
}

// Once checks stop and the last report has missed its usual grace, it no longer leads a coming leg.
export function airborneReportExpired(flight: Flight, now: DateTime.Utc) {
	return (
		trackingEnded(flight, now) &&
		knownAirborne(flight) &&
		Option.exists(flight.live, live =>
			pipe(
				live.checkedAt,
				DateTime.distance(now),
				Duration.isGreaterThan(graceOf(airbornePace(flight, live.checkedAt)))
			)
		)
	)
}

// Live data that missed two of the checks due after it no longer describes the flight, even once tracking stopped; an arrival is final. Checks come at the shorter of the pace when it was read and the pace now, since the pace quickens near departure.
function isStale(flight: Flight, now: DateTime.Utc) {
	if (airborneReportExpired(flight, now)) return true
	return Option.exists<FlightTracking>(
		flight.live,
		live =>
			live.state !== 'arrived' &&
			pipe(
				Array.getSomes([checkEvery(flight, live.checkedAt), checkEvery(flight, now)]),
				Array.match({
					onEmpty: () => Option.none<Duration.Duration>(),
					onNonEmpty: paces => Option.some(Array.min(paces, Duration.Order))
				}),
				Option.exists(every => pipe(live.checkedAt, DateTime.distance(now), Duration.isGreaterThan(graceOf(every))))
			)
	)
}

// What FlightAware last said while its reports keep coming; once stale, the clock speaks for it.
export function reported(flight: Flight, now: DateTime.Utc) {
	return Option.filter(flight.live, () => !isStale(flight, now))
}

function firstInstant(times: readonly DateTime.Utc[]) {
	return Array.match(times, {
		onEmpty: () => Option.none<DateTime.Utc>(),
		onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
	})
}

const gateExpiries = new WeakMap<Flight, Option.Option<DateTime.Utc>>()

// The first missed cutoff is final for this gate report, even if the pace later slows.
function gateExpiry(flight: Flight) {
	const cached = gateExpiries.get(flight)
	if (cached !== undefined) return cached
	const expiry = pipe(
		flight.live,
		Option.filter(live => Option.isSome(live.departureGate)),
		Option.flatMap(live => {
			const departure = departureOf(flight)
			const arrival = arrivalOf(flight)

			return pipe(
				[
					live.checkedAt,
					DateTime.subtractDuration(flight.departs, TRACKED),
					...Array.map(Record.values(CHECK_CUTS), before => DateTime.subtractDuration(departure, before)),
					DateTime.addDuration(departure, AFTER_DEPARTURE),
					pipe(arrival, DateTime.subtractDuration(BEFORE_LANDING), DateTime.addDuration('1 millis'))
				],
				Array.filterMap(start =>
					pipe(
						checkEvery(flight, start),
						Option.map(pace => DateTime.addDuration(live.checkedAt, Duration.sum(graceOf(pace), Duration.millis(1)))),
						Option.map(at => DateTime.max(start, at)),
						Option.filter(at => isStale(flight, at)),
						Option.match({onNone: () => Result.failVoid, onSome: Result.succeed})
					)
				),
				firstInstant
			)
		})
	)
	gateExpiries.set(flight, expiry)
	return expiry
}

export function nextGateExpiry(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flights,
		Array.map(gateExpiry),
		Array.getSomes,
		Array.filter(at => DateTime.isGreaterThan(at, now)),
		firstInstant
	)
}

// Only a fresh check can advertise a gate. The last-known value stays separate from it.
export function gateAt(flight: Flight, now: DateTime.Utc) {
	const stale =
		isStale(flight, now) || Option.exists(gateExpiry(flight), at => DateTime.isGreaterThanOrEqualTo(now, at))
	const lastKnown = Option.flatMap(flight.live, live => live.departureGate)
	const current = Option.filter(lastKnown, () => !stale)
	return {
		checkedAt: Option.map(flight.live, live => live.checkedAt),
		current,
		lastKnown,
		previous: Option.flatMap(current, () => Option.flatMap(flight.live, live => live.previousGate)),
		stale
	}
}

// Landed counts as arrived on the phone, the island and the server alike. A report that still has it flying wins over an estimate that passed.
export function arrived(flight: Flight, now: DateTime.Utc) {
	if (Option.exists(flight.live, live => live.state === 'arrived' || live.state === 'landed')) return true
	if (knownAirborne(flight)) return false
	return Option.isNone(reported(flight, now)) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(flight))
}

// A ticket without a live arrival retains the booked/estimated cutover, except when the provider saw it take off.
export function afterArrival(flight: Flight, now: DateTime.Utc, grace: Duration.Duration) {
	return (
		DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(flight), grace)) &&
		(arrived(flight, now) || cancelledOf(flight) || Option.exists(flight.live, live => live.state === 'diverted'))
	)
}

export function directionsTo(place: Place) {
	const destination = Option.match(Option.all({latitude: place.latitude, longitude: place.longitude}), {
		onNone: () => place.name,
		onSome: coordinates => `${coordinates.latitude},${coordinates.longitude}`
	})
	return `https://maps.apple.com/?${new URLSearchParams({daddr: destination})}`
}

export function travelLabel(minutes: number) {
	const hours = Math.floor(minutes / 60)
	const rest = Number.remainder(minutes, 60)
	if (hours === 0) return `${rest} min`
	if (rest === 0) return `${hours} h`
	return `${hours} h ${rest} min`
}

// The times to choose from, the saved one among them whatever it is.
export function travelOptions(saved?: number) {
	return pipe(
		Array.dedupe([...TRAVEL_CHOICES, ...Option.toArray(Option.fromUndefinedOr(saved))]),
		Array.sort(Number.Order),
		Array.map(minutes => ({checked: minutes === saved, label: travelLabel(minutes), minutes}))
	)
}
