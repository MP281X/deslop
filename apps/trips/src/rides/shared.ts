import {Array, DateTime, Duration, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {clockIn, inZone} from '@deslop/components/format'

import type {Ride, RideList, Place, Reservation} from './contract.ts'

// A coach and a place on a map as every surface words them.
export const PLACE_WORDS = {
	coach: (coach: string) => `Coach ${coach}`,
	maps: (name: string) => `Map of ${name}`
} as const

export const HOUR = Duration.hours(1)

export function isBooked(reservation: Pick<Reservation, 'status'>) {
	return reservation.status === 'confirmed'
}

export function cancelledOf(ride: Ride) {
	return !isBooked(ride.reservation) || Option.exists(ride.live, live => live.state === 'cancelled')
}

// Whether its operator saw it land, or get in.
export function landed(ride: Ride) {
	return Option.exists(ride.live, live => live.state === 'arrived' || live.state === 'landed')
}

export function labelled(label: string, value: Option.Option<string>) {
	return Option.map(value, found => `${label} ${found}`)
}

export function line(parts: Option.Option<string>[]) {
	return Array.join(Array.getSomes(parts), ' · ')
}

export function departureOf(ride: Ride) {
	return pipe(
		ride.live,
		Option.flatMap(live => Option.orElse(live.departureActual, () => live.departureEstimated)),
		Option.getOrElse(() => ride.departs)
	)
}

export function arrivalOf(ride: Ride) {
	return pipe(
		ride.live,
		Option.flatMap(live => Option.orElse(live.arrivalActual, () => live.arrivalEstimated)),
		Option.getOrElse(() => ride.arrives)
	)
}

// Whether a zoned instant shows the printed date and minute, so 30 February never reads as 2 March.
export function printedOn(time: string, at: DateTime.Zoned) {
	const parts = DateTime.toParts(at)
	return (
		`${parts.year}${pipe(
			[parts.month, parts.day, parts.hour, parts.minute],
			Array.map(part => String.padStart(`${part}`, 2, '0')),
			Array.join('')
		)}` === pipe(time, String.slice(0, 16), String.replaceAll(/\D/gu, ''))
	)
}

// A printed wall time in a named zone, as "2026-10-28T16:40": the one instant it names, or nothing for a time the place never shows, such as 30 February or 02:30 as summer time begins, and for one it shows twice, such as 02:30 as summer time ends, rather than choosing either.
export function wallTime(time: string, timeZone: string) {
	return pipe(
		DateTime.makeZoned(time, {adjustForTimeZone: true, disambiguation: 'reject', timeZone}),
		Option.filter(at => printedOn(time, at)),
		Option.map(DateTime.toUtc)
	)
}

// The local date at a place, as midnight UTC of that date, so dates in different zones compare by the calendar.
export function localDate(at: DateTime.Utc, timeZone: string) {
	const parts = DateTime.toParts(DateTime.makeZonedUnsafe(at, {timeZone}))
	return DateTime.makeUnsafe({day: parts.day, month: parts.month, year: parts.year})
}

// The calendar days from one place's local date to another's, as a traveller counts them, whatever the hours between.
export function daysBetween(from: DateTime.Utc, fromZone: string, to: DateTime.Utc, toZone: string) {
	return localDate(from, fromZone).pipe(DateTime.distance(localDate(to, toZone)), Duration.toDays, Number.round(0))
}

export function clockFromDeparture(ride: Ride, at: DateTime.Utc, zone: string) {
	const clock = clockIn(at, zone)
	const days = daysBetween(departureOf(ride), ride.from.timeZone, at, zone)
	if (days === 0) return clock
	if (days > 0) return `${clock} +${days}`
	return `${clock} −${-days}`
}

// The days a clock lands after or before the day it set out, as boarding passes print it: " +1", " −1" or nothing.
export function arrivalClockOf(ride: Ride) {
	return clockFromDeparture(ride, arrivalOf(ride), ride.to.timeZone)
}

// Soonest first, live delays included.
export const byDeparture = Order.mapInput(DateTime.Order, departureOf)

// By the booked departure, then id, so two at one minute always stand the same way round.
export const byBooked = pipe(
	DateTime.Order,
	Order.mapInput((ride: Ride) => ride.departs),
	Order.combine(Order.mapInput(Order.String, ride => ride.id))
)

// Where a leg is boarded once posted: a flight's gate, a train's platform.
export function postOf(ride: Ride) {
	if (ride.mode === 'bus') return 'Bay'
	return ride.mode === 'train' ? 'Platform' : 'Gate'
}

// A service's number without its designator, which some tickets print before it.
export function digitsOf(ride: Ride) {
	return String.trim(
		String.startsWith(ride.number, ride.airlineCode) ? String.slice(ride.number, ride.airlineCode.length) : ride.number
	)
}

// A service's number as the ticket prints it, its designator beside its digits: "178" and "BA178" both read "BA 178", a Frecciarossa "FR 9515".
export function titleOf(ride: Ride) {
	return String.isEmpty(ride.number) ? ride.airline : String.trim(`${ride.airlineCode} ${digitsOf(ride)}`)
}

export function cityOf(place: Place) {
	return Option.getOrElse(place.city, () => place.name)
}

// Where a ride goes: the city, or the station when it stays in the one it left.
export function destinationOf(ride: Ride) {
	return cityOf(ride.from) === cityOf(ride.to) ? ride.to.name : cityOf(ride.to)
}

// Where a ride leaves from, told the same way.
export function originOf(ride: Ride) {
	return cityOf(ride.from) === cityOf(ride.to) ? ride.from.name : cityOf(ride.from)
}

// A ride as its tile names it, where it goes and its day: `Milan, Sun 27 Dec`.
export function placeAndDay(ride: Ride) {
	return `${destinationOf(ride)}, ${inZone(DateTime.makeZonedUnsafe(departureOf(ride), {timeZone: ride.from.timeZone}), 'weekday')}`
}

// "Rome → London", or the stations' names when both ends are in one city: "Milano Rogoredo → Milano Centrale".
export function routeOf(ride: Ride) {
	return `${originOf(ride)} → ${destinationOf(ride)}`
}

export const HORIZON = Duration.hours(47)

const TRACKED = Duration.hours(46)

const CHECK_CUTS = {
	day: Duration.hours(24),
	near: Duration.hours(3),
	ready: Duration.minutes(90),
	sixHours: Duration.hours(6)
}

// The operators cost nothing to ask, so a train has one pace while it is followed.
const TRAIN_PACE = Duration.minutes(2)

const AFTER_DEPARTURE = Duration.minutes(30)

const BEFORE_LANDING = Duration.minutes(45)

const AFTER_LANDING = Duration.minutes(15)

// In the air every quarter hour, and every five minutes from 45 minutes before the landing to a quarter hour after it.
function airbornePace(ride: Ride, now: DateTime.Utc) {
	const lands = arrivalOf(ride)
	if (
		DateTime.isGreaterThan(now, DateTime.subtractDuration(lands, BEFORE_LANDING)) &&
		DateTime.isLessThan(now, DateTime.addDuration(lands, AFTER_LANDING))
	) {
		return Duration.minutes(5)
	}
	return Duration.minutes(15)
}

const TRAIN_HOLD = Duration.minutes(30)

const FLIGHT_HOLD = Duration.hours(2)

// A ride never reported arriving is let go once tracking stops: half an hour after a train was due, two hours after a flight.
function trackingEnded(ride: Ride, now: DateTime.Utc) {
	return DateTime.isGreaterThan(
		now,
		DateTime.addDuration(arrivalOf(ride), ride.mode === 'train' ? TRAIN_HOLD : FLIGHT_HOLD)
	)
}

// Whether nothing more is to be heard of a ride. A train that drops a stop still runs, and the stop may come back.
function lastReported(ride: Ride) {
	return (
		cancelledOf(ride) ||
		landed(ride) ||
		(ride.mode !== 'train' && Option.exists(ride.live, live => live.state === 'diverted'))
	)
}

function groundPace(ride: Ride, now: DateTime.Utc) {
	// On the ground the pace quickens at each cutover, inclusive: every two minutes only from 90 minutes out, while the gate is unknown and before the booked departure, then every five.
	const left = DateTime.distance(now, departureOf(ride))
	if (Duration.isGreaterThan(left, CHECK_CUTS.day)) return Duration.hours(6)
	if (Duration.isGreaterThan(left, CHECK_CUTS.sixHours)) return Duration.hours(3)
	if (Duration.isGreaterThan(left, CHECK_CUTS.near)) return Duration.minutes(30)
	if (Duration.isGreaterThan(left, CHECK_CUTS.ready)) return Duration.minutes(10)
	if (DateTime.isLessThan(now, ride.departs) && !Option.exists(ride.live, live => Option.isSome(live.departureGate))) {
		return Duration.minutes(2)
	}
	return Duration.minutes(5)
}

// The pace of checks by how far the flight is: sparse while little can change, every two minutes in the last 90 minutes until the gate is posted, and none once it landed; at most about a hundred lookups a flight against FlightAware's thousand a month.
export function checkEvery(ride: Ride, now: DateTime.Utc) {
	if (ride.mode === 'bus') return Option.none<Duration.Duration>()
	const state = Option.map(ride.live, Struct.get('state'))
	if (
		lastReported(ride) ||
		DateTime.isLessThan(now, DateTime.subtractDuration(ride.departs, TRACKED)) ||
		trackingEnded(ride, now)
	) {
		return Option.none<Duration.Duration>()
	}
	if (ride.mode === 'train') {
		return Option.liftPredicate(TRAIN_PACE, () =>
			DateTime.isGreaterThanOrEqualTo(now, DateTime.subtractDuration(ride.departs, CHECK_CUTS.near))
		)
	}
	// Half an hour past its departure time with no word of takeoff, a flight is paced as if in the air.
	if (
		Option.contains(state, 'airborne') ||
		DateTime.isGreaterThanOrEqualTo(now, DateTime.addDuration(departureOf(ride), AFTER_DEPARTURE))
	) {
		return Option.some(airbornePace(ride, now))
	}

	return Option.some(groundPace(ride, now))
}

export function knownAirborne(ride: Ride) {
	return !cancelledOf(ride) && Option.exists(ride.live, live => live.state === 'airborne')
}

// The soonest of them.
export function firstInstant(times: readonly DateTime.Utc[]) {
	return Array.match(times, {
		onEmpty: () => Option.none<DateTime.Utc>(),
		onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
	})
}

// When a fact read at `at` stops describing its ride: two of the checks due after it were missed, at the pace of its reading or a quicker one since. The first missed cutoff is final, even if the pace later slows; an arrival never expires.
function expiryAt(ride: Ride, at: DateTime.Utc) {
	const departure = departureOf(ride)
	return pipe(
		[
			at,
			DateTime.subtractDuration(ride.departs, TRACKED),
			...Array.map(Record.values(CHECK_CUTS), before => DateTime.subtractDuration(departure, before)),
			DateTime.addDuration(departure, AFTER_DEPARTURE),
			pipe(arrivalOf(ride), DateTime.subtractDuration(BEFORE_LANDING), DateTime.addDuration('1 millis'))
		],
		Array.filter(DateTime.isGreaterThanOrEqualTo(at)),
		Array.map(start =>
			Option.map(checkEvery(ride, start), pace =>
				DateTime.max(
					start,
					DateTime.addDuration(
						at,
						pipe(pace, Duration.times(2), Duration.sum(Duration.minutes(2)), Duration.sum(Duration.millis(1)))
					)
				)
			)
		),
		Array.getSomes,
		firstInstant
	)
}

function gateExpiryOf(ride: Ride) {
	return Option.flatMap(ride.live, live => Option.flatMap(live.gateCheckedAt, at => expiryAt(ride, at)))
}

function statusExpiryOf(ride: Ride) {
	return Option.flatMap(ride.live, live => Option.flatMap(live.statusCheckedAt, at => expiryAt(ride, at)))
}

function statusStaleAt(ride: Ride, now: DateTime.Utc) {
	return Option.exists(statusExpiryOf(ride), DateTime.isLessThanOrEqualTo(now))
}

// Until when its operator's word on the platform it gets in at holds. Once it arrived it holds for good.
export function alightsExpiry(ride: Ride, now: DateTime.Utc) {
	return Option.filter(
		statusExpiryOf(ride),
		at =>
			!landed(ride) &&
			DateTime.isGreaterThan(at, now) &&
			Option.exists(ride.live, live => Option.isSome(live.arrivalGate))
	)
}

// What the operator last said while its reports keep coming; once stale or never reported, the clock speaks for it.
export function reported(ride: Ride, now: DateTime.Utc) {
	return Option.filter(ride.live, live => Option.isSome(live.statusCheckedAt) && !statusStaleAt(ride, now))
}

export function nextGateExpiry(rides: RideList, now: DateTime.Utc) {
	return pipe(
		rides,
		Array.filter(ride => Option.exists(ride.live, live => Option.isSome(live.departureGate))),
		Array.map(gateExpiryOf),
		Array.getSomes,
		Array.filter(at => DateTime.isGreaterThan(at, now)),
		firstInstant
	)
}

// Only a fresh check of the platform can advertise it, and only a fresh operator check certifies status and delay.
export function gateAt(ride: Ride, now: DateTime.Utc) {
	const checkedAt = Option.flatMap(ride.live, Struct.get('gateCheckedAt'))
	const stale = Option.exists(gateExpiryOf(ride), DateTime.isLessThanOrEqualTo(now))
	const statusCheckedAt = Option.flatMap(ride.live, Struct.get('statusCheckedAt'))
	const statusStale = statusStaleAt(ride, now)
	const lastKnown = Option.flatMap(ride.live, Struct.get('departureGate'))
	const current =
		ride.mode === 'bus' ? ride.from.bay : Option.filter(lastKnown, () => Option.isSome(checkedAt) && !stale)
	return {
		checkedAt,
		current,
		lastKnown,
		previous: Option.flatMap(current, () => Option.flatMap(ride.live, Struct.get('previousGate'))),
		stale,
		statusCheckedAt,
		statusStale
	}
}

// Landed counts as arrived on the phone, the island and the server alike. One still to leave has not, however long ago it was due. One nobody saw land arrives when it is let go; until then a report that has it flying wins over an estimate that passed.
export function arrived(ride: Ride, now: DateTime.Utc) {
	if (landed(ride)) return true
	if (DateTime.isLessThan(now, departureOf(ride))) return false
	if (trackingEnded(ride, now)) return true
	if (knownAirborne(ride)) return false
	return Option.isNone(reported(ride, now)) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))
}

// Whether a ride is over: an hour after it arrived, by the provider or else the clock, and at once when a cancelled one would have.
export function afterArrival(ride: Ride, now: DateTime.Utc) {
	if (cancelledOf(ride)) return DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))
	return (
		DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(ride), HOUR)) &&
		(arrived(ride, now) || Option.exists(ride.live, live => live.state === 'diverted'))
	)
}

export function placeName(place: Place) {
	return pipe(
		place.city,
		Option.filter(city => !String.includes(String.toLowerCase(place.name), String.toLowerCase(city))),
		Option.match({onNone: () => place.name, onSome: city => `${place.name}, ${city}`})
	)
}

export function mapsLink(place: Place) {
	const target = Option.match(Option.all({latitude: place.latitude, longitude: place.longitude}), {
		onNone: () => ({q: placeName(place)}),
		onSome: coordinates => ({ll: `${coordinates.latitude},${coordinates.longitude}`, q: place.name})
	})
	return `https://maps.apple.com/?${new URLSearchParams(target)}`
}

// Airports by their code; stations and stops by their name, even for bus and rail at one stop.
export function samePlace(left: Place, right: Place) {
	return Option.match(Option.all([left.code, right.code]), {
		onNone: () =>
			String.toUpperCase(cityOf(left)) === String.toUpperCase(cityOf(right)) &&
			String.toUpperCase(String.trim(left.name)) === String.toUpperCase(String.trim(right.name)),
		onSome: codes => codes[0] === codes[1]
	})
}
