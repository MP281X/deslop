import {
	Array,
	DateTime,
	Duration,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {clockIn} from '@deslop/components/format'

import type {Flight, FlightList, FlightTracking, Mode, Place, Traveller} from './contract.ts'

export const HOUR = Duration.hours(1)

export function isBooked(traveller: Pick<Traveller, 'status'>) {
	return traveller.status === 'confirmed'
}

export function cancelledOf(flight: Flight) {
	if (Array.isReadonlyArrayNonEmpty(flight.travellers) && !Array.some(flight.travellers, isBooked)) return true
	return Option.exists<FlightTracking>(flight.live, live => live.state === 'cancelled')
}

export function labelled(label: string, value: Option.Option<string>) {
	return Option.map(value, found => `${label} ${found}`)
}

export function line(parts: Option.Option<string>[]) {
	return Array.join(Array.getSomes(parts), ' · ')
}

// A train saved before coaches were kept holds "7 9A" in its seat; a lone value then could be either, so it stays a seat.
export function placeOf(traveller: Traveller, mode: Mode) {
	if (mode !== 'train' || Option.isSome(traveller.coach)) return {coach: traveller.coach, seat: traveller.seat}
	const parts = pipe(traveller.seat, Option.map(String.split(' ')), Option.getOrElse(Array.empty<string>))
	if (parts.length < 2) return {coach: Option.none<string>(), seat: traveller.seat}
	return {coach: Option.some(pipe(parts, Array.dropRight(1), Array.join(' '))), seat: Array.last(parts)}
}

// A traveller's place in one value: "7 9A" for a coach and seat, "Coach 7" for a coach alone, else the seat.
export function placeLabel(traveller: Traveller, mode: Mode) {
	const place = placeOf(traveller, mode)
	return Option.match(place.coach, {
		onNone: () => place.seat,
		onSome: coach =>
			Option.some(Option.match(place.seat, {onNone: () => `Coach ${coach}`, onSome: seat => `${coach} ${seat}`}))
	})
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

export function arrivalOf(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(live => Option.orElse(live.arrivalActual, () => live.arrivalEstimated)),
		Option.getOrElse(() => flight.arrives)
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
	if (flight.mode === 'bus') return 'Bay'
	return flight.mode === 'train' ? 'Platform' : 'Gate'
}

// A service's number as a departures board prints it, its designator joined to its digits: "178" and "BA 178" both read "BA178", a Frecciarossa "FR9515". An operator named in a word, such as Italo, keeps its space.
export function titleOf(flight: Flight) {
	if (String.isEmpty(flight.number)) return flight.airline
	const printed = String.startsWith(flight.number, flight.airlineCode)
		? flight.number
		: `${flight.airlineCode} ${flight.number}`
	return flight.airlineCode.length > 3 ? printed : String.replaceAll(printed, /\s+/gu, '')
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
	if (flight.mode === 'bus') return {from: cityOf(flight.from), to: cityOf(flight.to)}
	const codes = Option.all({from: flight.from.code, to: flight.to.code})
	if (flight.mode === 'train' && !Option.exists(codes, found => found.from !== found.to)) {
		return {from: flight.from.name, to: flight.to.name}
	}
	return {
		from: Option.getOrElse(flight.from.code, () => cityOf(flight.from)),
		to: Option.getOrElse(flight.to.code, () => cityOf(flight.to))
	}
}

// The two ends told apart at a glance: a flight's airport codes; within one city, each station's own name, "Termini → Tiburtina"; else each station's province code, or its city, before its own name, Centrale as the board shortens it, "MI C.le → RM Termini", or the code alone for a city's only station.
export function shortEndsOf(flight: Flight) {
	if (flight.mode === 'flight') {
		return {
			from: Option.getOrElse(flight.from.code, () => cityOf(flight.from)),
			to: Option.getOrElse(flight.to.code, () => cityOf(flight.to))
		}
	}
	const within = String.toUpperCase(cityOf(flight.from)) === String.toUpperCase(cityOf(flight.to))
	function end(place: Place) {
		const city = cityOf(place)
		const prefix = Option.getOrElse(place.code, () => city)
		// The station's own name within its city, as its departures board tells it from the city's others: "Roma Termini" is "Termini"; none when the name is the city's alone or does not start with it.
		return pipe(
			place.name,
			Option.liftPredicate(name => String.startsWith(String.toLowerCase(name), `${String.toLowerCase(city)} `)),
			Option.map(name => String.trim(String.slice(name, city.length))),
			Option.filter(String.isNonEmpty),
			Option.match({
				// The station and its city may be in different languages. Prefer an unambiguous code to a clipped pair of full names.
				onNone: () => (!within && (place.name === city || Option.isSome(place.code)) ? prefix : place.name),
				onSome: part => (within ? part : `${prefix} ${String.replace(part, /\bCentrale\b/u, 'C.le')}`)
			})
		)
	}
	return {from: end(flight.from), to: end(flight.to)}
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
	if (flight.mode === 'bus') return Option.none<Duration.Duration>()
	const state = Option.map(flight.live, Struct.get('state'))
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
	if (Predicate.isNotUndefined(cached)) return cached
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
	const lastKnown = Option.flatMap(flight.live, Struct.get('departureGate'))
	const current = flight.mode === 'bus' ? flight.from.bay : Option.filter(lastKnown, () => !stale)
	return {
		checkedAt: Option.map(flight.live, Struct.get('checkedAt')),
		current,
		lastKnown,
		previous: Option.flatMap(current, () => Option.flatMap(flight.live, Struct.get('previousGate'))),
		stale
	}
}

// Landed counts as arrived on the phone, the island and the server alike. A report that still has it flying wins over an estimate that passed.
export function arrived(flight: Flight, now: DateTime.Utc) {
	if (Option.exists(flight.live, live => live.state === 'arrived' || live.state === 'landed')) return true
	if (knownAirborne(flight)) return false
	return Option.isNone(reported(flight, now)) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(flight))
}

// The gate last reported and when it was checked, for a leg still to board whose gate is no longer current or whose board is saved or kept through an outage. Expiry still withdraws the current gate, and a report that dropped the gate leaves nothing to show.
export function lastKnownGate(flight: Flight, now: DateTime.Utc, options: {readonly current?: boolean}) {
	const gate = gateAt(flight, now)
	if (flight.mode === 'bus' || cancelledOf(flight) || arrived(flight, now)) return Option.none()
	if (options.current !== false && !gate.stale) return Option.none()
	return Option.map(Option.all({checked: gate.checkedAt, value: gate.lastKnown}), found => ({
		checked: clockIn(found.checked, flight.from.timeZone),
		label: `Last known ${String.toLowerCase(postOf(flight))}`,
		value: found.value
	}))
}

// A ticket without a live arrival retains the booked/estimated cutover, except when the provider saw it take off.
export function afterArrival(flight: Flight, now: DateTime.Utc) {
	return (
		DateTime.isGreaterThan(now, DateTime.addDuration(arrivalOf(flight), HOUR)) &&
		(arrived(flight, now) || cancelledOf(flight) || Option.exists(flight.live, live => live.state === 'diverted'))
	)
}

export type MapMode = typeof MapMode.Type
export const MapMode = Schema.Literals(['place', 'directions'])

export function mapsLink(place: Place, mode: MapMode) {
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
	if (mode === 'directions') return `https://maps.apple.com/?${new URLSearchParams({daddr: target})}`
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
