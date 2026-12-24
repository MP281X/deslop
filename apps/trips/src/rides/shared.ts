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

// The days a clock lands after or before the day it set out, as boarding passes print it: " +1", " −1" or nothing.
export function arrivalClockOf(ride: Ride) {
	const clock = clockIn(arrivalOf(ride), ride.to.timeZone)
	const days = daysBetween(departureOf(ride), ride.from.timeZone, arrivalOf(ride), ride.to.timeZone)
	if (days === 0) return clock
	if (days > 0) return `${clock} +${days}`
	return `${clock} −${-days}`
}

// Soonest first, live delays included.
export const byDeparture = Order.mapInput(DateTime.Order, departureOf)

// Where a leg is boarded once posted: a flight's gate, a train's platform.
export function postOf(ride: Ride) {
	if (ride.mode === 'bus') return 'Bay'
	return ride.mode === 'train' ? 'Platform' : 'Gate'
}

// A service's number as the ticket prints it, its designator beside its digits: "178" and "BA178" both read "BA 178", a Frecciarossa "FR 9515".
export function titleOf(ride: Ride) {
	if (String.isEmpty(ride.number)) return ride.airline
	const number = String.trim(
		String.startsWith(ride.number, ride.airlineCode) ? String.slice(ride.number, ride.airlineCode.length) : ride.number
	)
	return String.trim(`${ride.airlineCode} ${number}`)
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
	if (cityOf(ride.from) === cityOf(ride.to)) return `${ride.from.name} → ${ride.to.name}`
	return `${cityOf(ride.from)} → ${cityOf(ride.to)}`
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
export const TRAIN_PACE = Duration.minutes(2)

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

// A flight it never reported landing is let go two hours after it was due.
function trackingEnded(ride: Ride, now: DateTime.Utc) {
	return DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(ride), Duration.hours(2)))
}

// Whether nothing more is to be heard of a ride. A train that drops a stop still runs, and the stop may come back.
function lastReported(ride: Ride) {
	return (
		cancelledOf(ride) ||
		Option.exists(
			ride.live,
			live =>
				live.state === 'landed' || live.state === 'arrived' || (live.state === 'diverted' && ride.mode !== 'train')
		)
	)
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
	if (ride.mode === 'train') return Option.some(TRAIN_PACE)
	// Half an hour past its departure time with no word of takeoff, a flight is paced as if in the air.
	if (
		Option.contains(state, 'airborne') ||
		DateTime.isGreaterThanOrEqualTo(now, DateTime.addDuration(departureOf(ride), AFTER_DEPARTURE))
	) {
		return Option.some(airbornePace(ride, now))
	}

	// On the ground the pace quickens at each cutover, inclusive: every two minutes only from 90 minutes out, while the gate is unknown and before the booked departure, then every five.
	const left = DateTime.distance(now, departureOf(ride))
	if (Duration.isGreaterThan(left, CHECK_CUTS.day)) return Option.some(Duration.hours(6))
	if (Duration.isGreaterThan(left, CHECK_CUTS.sixHours)) return Option.some(Duration.hours(3))
	if (Duration.isGreaterThan(left, CHECK_CUTS.near)) return Option.some(Duration.minutes(30))
	if (Duration.isGreaterThan(left, CHECK_CUTS.ready)) return Option.some(Duration.minutes(10))
	if (DateTime.isLessThan(now, ride.departs) && !Option.exists(ride.live, live => Option.isSome(live.departureGate))) {
		return Option.some(Duration.minutes(2))
	}
	return Option.some(Duration.minutes(5))
}

export function knownAirborne(ride: Ride) {
	return !cancelledOf(ride) && Option.exists(ride.live, live => live.state === 'airborne')
}

function firstInstant(times: readonly DateTime.Utc[]) {
	return Array.match(times, {
		onEmpty: () => Option.none<DateTime.Utc>(),
		onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
	})
}

// When a report stops describing its ride: two of the checks due after it were missed, at the pace of its reading or a quicker one since. The first missed cutoff is final, even if the pace later slows; an arrival never expires.
function expiryOf(ride: Ride) {
	return Option.flatMap(ride.live, live => {
		const departure = departureOf(ride)
		return pipe(
			[
				live.checkedAt,
				DateTime.subtractDuration(ride.departs, TRACKED),
				...Array.map(Record.values(CHECK_CUTS), before => DateTime.subtractDuration(departure, before)),
				DateTime.addDuration(departure, AFTER_DEPARTURE),
				pipe(arrivalOf(ride), DateTime.subtractDuration(BEFORE_LANDING), DateTime.addDuration('1 millis'))
			],
			Array.filter(DateTime.isGreaterThanOrEqualTo(live.checkedAt)),
			Array.map(start =>
				pipe(
					checkEvery(ride, start),
					// A flight reported flying long after it was due still had a check due after that one.
					Option.orElse(() => (knownAirborne(ride) ? Option.some(airbornePace(ride, start)) : Option.none())),
					Option.map(pace =>
						DateTime.max(
							start,
							DateTime.addDuration(
								live.checkedAt,
								pipe(pace, Duration.times(2), Duration.sum(Duration.minutes(2)), Duration.sum(Duration.millis(1)))
							)
						)
					)
				)
			),
			Array.getSomes,
			firstInstant
		)
	})
}

function staleAt(ride: Ride, now: DateTime.Utc) {
	return Option.exists(expiryOf(ride), DateTime.isLessThanOrEqualTo(now))
}

// What FlightAware last said while its reports keep coming; once stale, the clock speaks for it.
export function reported(ride: Ride, now: DateTime.Utc) {
	return Option.filter(ride.live, () => !staleAt(ride, now))
}

// A flight still reported flying once checks stopped no longer leads a coming leg.
export function airborneReportExpired(ride: Ride, now: DateTime.Utc) {
	return trackingEnded(ride, now) && knownAirborne(ride) && staleAt(ride, now)
}

export function nextGateExpiry(rides: RideList, now: DateTime.Utc) {
	return pipe(
		rides,
		Array.filter(ride => Option.exists(ride.live, live => Option.isSome(live.departureGate))),
		Array.map(expiryOf),
		Array.getSomes,
		Array.filter(at => DateTime.isGreaterThan(at, now)),
		firstInstant
	)
}

// Only a fresh check can advertise a gate. The last-known value stays separate from it.
export function gateAt(ride: Ride, now: DateTime.Utc) {
	const stale = staleAt(ride, now)
	const lastKnown = Option.flatMap(ride.live, Struct.get('departureGate'))
	const current = ride.mode === 'bus' ? ride.from.bay : Option.filter(lastKnown, () => !stale)
	return {
		checkedAt: Option.map(ride.live, Struct.get('checkedAt')),
		current,
		lastKnown,
		previous: Option.flatMap(current, () => Option.flatMap(ride.live, Struct.get('previousGate'))),
		stale
	}
}

// Landed counts as arrived on the phone, the island and the server alike. A report that still has it flying wins over an estimate that passed.
export function arrived(ride: Ride, now: DateTime.Utc) {
	if (Option.exists(ride.live, live => live.state === 'arrived' || live.state === 'landed')) return true
	if (knownAirborne(ride)) return false
	return Option.isNone(reported(ride, now)) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))
}

// The gate last reported and when it was checked, for a leg still to board whose gate is no longer current or whose board is saved or kept through an outage. Expiry still withdraws the current gate, and a report that dropped the gate leaves nothing to show.
export function lastKnownGate(ride: Ride, now: DateTime.Utc, options: {readonly current?: boolean}) {
	const gate = gateAt(ride, now)
	if (ride.mode === 'bus' || cancelledOf(ride) || arrived(ride, now)) return Option.none()
	if (options.current !== false && !gate.stale) return Option.none()
	return Option.map(Option.all({checked: gate.checkedAt, value: gate.lastKnown}), found => ({
		checked: clockIn(found.checked, ride.from.timeZone),
		label: `Last known ${String.toLowerCase(postOf(ride))}`,
		value: found.value
	}))
}

// A ticket without a live arrival retains the booked/estimated cutover, except when the provider saw it take off.
export function afterArrival(ride: Ride, now: DateTime.Utc) {
	return (
		DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(ride), HOUR)) &&
		(arrived(ride, now) || cancelledOf(ride) || Option.exists(ride.live, live => live.state === 'diverted'))
	)
}

export function mapsLink(place: Place) {
	const target = Option.match(Option.all({latitude: place.latitude, longitude: place.longitude}), {
		onNone: () =>
			Option.match(place.city, {
				onNone: () => place.name,
				onSome: city =>
					String.includes(String.toLowerCase(place.name), String.toLowerCase(city))
						? place.name
						: `${place.name}, ${city}`
			}),
		onSome: coordinates => `${coordinates.latitude},${coordinates.longitude}`
	})
	const pinned = Option.isSome(place.latitude) && Option.isSome(place.longitude)
	return `https://maps.apple.com/?${new URLSearchParams(pinned ? {ll: target, q: place.name} : {q: target})}`
}

// A province code can represent several stations. Match actual stations, even for bus and rail at one stop.
export function samePlace(left: Place, right: Place) {
	const airports = Option.all([left.code, right.code])
	if (Option.exists(airports, codes => codes[0].length === 3 && codes[1].length === 3)) {
		return Option.exists(airports, codes => codes[0] === codes[1])
	}
	return (
		String.toUpperCase(cityOf(left)) === String.toUpperCase(cityOf(right)) &&
		String.toUpperCase(String.trim(left.name)) === String.toUpperCase(String.trim(right.name))
	)
}

export function moved(booked: DateTime.Utc, latest: DateTime.Utc) {
	return !DateTime.Equivalence(DateTime.startOf(booked, 'minute'), DateTime.startOf(latest, 'minute'))
}
