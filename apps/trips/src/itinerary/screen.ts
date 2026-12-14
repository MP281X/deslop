import {Array, DateTime, Function, HashMap, HashSet, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {bookedPlaces, boardingPost, changeWords, stationChange, troubleOf} from './shared.ts'
import type {ProblemStatus} from './shared.ts'

import {comingOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightList, Mode} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrived,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	endsOf,
	gateAt,
	lastKnownGate,
	isBooked,
	line,
	mapsLink,
	postOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {boardsAt, delayOf, legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

export type Leg = ReturnType<typeof legOf>

// A warning said where it applies, in the colour of how bad it is.
export type LegNotice = {readonly status: ProblemStatus; readonly text: string}

// Where the travellers sit: their seats, or a train's coach when the ticket prints no seat, which is never called a seat.
export type PlaceKind = typeof PlaceKind.Type
export const PlaceKind = Schema.Literals(['coach', 'seat'])

export type Places = {readonly kind: PlaceKind; readonly label: string; readonly value: string}

export function placesOf(flight: Flight) {
	const places = bookedPlaces(flight)
	if (Array.isReadonlyArrayNonEmpty(places.seats)) {
		return Option.some<Places>({kind: 'seat', label: places.seats.length > 1 ? 'Seats' : 'Seat', value: places.text})
	}
	return Option.liftPredicate<Places>(
		{kind: 'coach', label: places.coaches.length > 1 ? 'Coaches' : 'Coach', value: Array.join(places.coaches, ' · ')},
		() => Array.isReadonlyArrayNonEmpty(places.coaches)
	)
}

function legOf(
	day: Journey,
	index: number,
	now: DateTime.Utc,
	ticket: Option.Option<FlightDocument['id']>,
	options: {readonly current?: boolean}
) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const problem = troubleOf(flight, now)
	const going = !arrived(flight, now)
	const late = going && delayOf(flight) >= 5
	const gate = gateAt(flight, now)
	const changed = going && Option.isSome(gate.previous)
	const feeder = pipe(
		day,
		Array.get(Number.decrement(index)),
		Option.filter(() => !cancelledOf(flight))
	)
	const transfer = Option.map(feeder, before => changeWords(before, flight))
	const overnight = daysBetween(
		departureOf(Array.headNonEmpty(day)),
		Array.headNonEmpty(day).from.timeZone,
		departureOf(flight),
		flight.from.timeZone
	)
	const ends = endsOf(flight)
	const status = pipe(
		problem,
		Option.map(Struct.get('status')),
		Option.orElse(() =>
			Option.liftPredicate('warning' as const, () => late || changed || Option.exists(transfer, Struct.get('tight')))
		)
	)
	return {
		arrives: arrivalClockOf(flight),
		departs: `${clockIn(departureOf(flight), flight.from.timeZone)}${overnight > 0 ? ` +${overnight}` : ''}`,
		// Under the route: its number and where it is boarded, once posted.
		detail: line([
			Option.some(titleOf(flight)),
			Option.filter(boardingPost(flight, now, options), () => going && !cancelledOf(flight)),
			Option.liftPredicate('Scheduled', () => flight.mode === 'bus' && !cancelledOf(flight))
		]),
		id: flight.id,
		// What went wrong with the leg, else its delay, said beside it.
		issue: Option.firstSomeOf([
			Option.map(problem, issue => ({status: issue.status, text: issue.reason}) satisfies LegNotice),
			Option.liftPredicate({status: 'warning', text: `+${delayOf(flight)} min`} satisfies LegNotice, () => late)
		]),
		mode: flight.mode,
		name: `${ends.from} → ${ends.to}`,
		status,
		symbol: MODE_SYMBOLS[flight.mode],
		ticket,
		transfer: Option.map(transfer, change => ({
			text: line([Option.some(change.label), Option.flatMap(feeder, before => stationChange(before, flight))]),
			tight: change.tight
		}))
	}
}

function dayWords(flight: Flight, now: DateTime.Utc) {
	const ahead = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (ahead === 0) return 'Today'
	if (ahead === 1) return 'Tomorrow'
	return DateTime.format(departureOf(flight), {
		day: 'numeric',
		locale: 'en-GB',
		month: 'short',
		timeZone: flight.from.timeZone,
		weekday: 'short'
	})
}

// The leg the day waits on, told large: its two ends with their times and any delay, then boarding, where it is boarded with the post it moved from, and where the travellers sit.
export type Next = ReturnType<typeof nextOf>

function nextOf(
	flight: Flight,
	now: DateTime.Utc,
	documents: readonly FlightDocument[],
	options: {readonly current?: boolean}
) {
	const last = lastKnownGate(flight, now, options)
	const tickets = Array.filter(documents, doc => doc.flightId === flight.id)
	const ends = endsOf(flight)
	const gate = gateAt(flight, now)
	const going = !arrived(flight, now) && !cancelledOf(flight)
	const minutes = delayOf(flight)
	return {
		arrives: arrivalClockOf(flight),
		boarding: pipe(
			flight.boardingAt,
			Option.filter(() => going && flight.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
		),
		carrier: flight.airline,
		delay: Option.liftPredicate(`+${minutes}m`, () => going && minutes >= 5),
		departs: clockIn(departureOf(flight), flight.from.timeZone),
		directions: Option.liftPredicate(mapsLink(flight.from, 'directions'), () =>
			Array.some(flight.travellers, isBooked)
		),
		from: ends.from,
		fromCity: flight.mode === 'flight' ? cityOf(flight.from) : flight.from.name,
		id: flight.id,
		issue: Option.match(last, {
			onNone: () =>
				Option.map(troubleOf(flight, now), issue => ({status: issue.status, text: issue.reason}) satisfies LegNotice),
			onSome: found =>
				Option.some<LegNotice>({status: 'warning', text: `${found.label} ${found.value} · checked ${found.checked}`})
		}),
		mode: flight.mode satisfies Mode,
		number: titleOf(flight),
		places: Option.filter(placesOf(flight), () => going),
		post: pipe(
			gate.current,
			Option.filter(() => going && Option.isNone(last)),
			Option.map(current => ({label: postOf(flight), value: current, was: gate.previous}))
		),
		symbol: MODE_SYMBOLS[flight.mode],
		tickets: Array.map(tickets, Struct.get('id')),
		to: ends.to,
		toCity: flight.mode === 'flight' ? cityOf(flight.to) : flight.to.name,
		when: dayWords(flight, now)
	}
}

export function positionOf(flight: Flight, flights: FlightList) {
	const day = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	const index = pipe(
		day,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0))
	)
	return {day, index, next: Array.get(day, Number.increment(index))}
}

export type Itinerary = ReturnType<typeof itinerary>

// Keep the complete connection, including legs already travelled, until the last leg moves into Past.
export function itinerary(
	flights: FlightList,
	now: DateTime.Utc,
	documents: readonly FlightDocument[],
	options: {readonly current?: boolean} = {}
) {
	const coming = comingOf(flights, now)
	const tickets = HashMap.fromIterable(Array.map(Array.reverse(documents), doc => Tuple.make(doc.flightId, doc.id)))
	const days = pipe(
		coming,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const active = HashSet.fromIterable(Array.flatMap(days, day => Array.map(day, Struct.get('id'))))
	const past = Array.filter(pastOf(flights, now), flight => !HashSet.has(active, flight.id))
	const sections = [
		...Array.map(days, day => {
			const first = Array.headNonEmpty(day)
			const label = dayWords(first, now)
			return {
				key: first.id,
				legs: Array.map(day, (flight, index) => legOf(day, index, now, HashMap.get(tickets, flight.id), options)),
				title: label
			}
		}),
		...(Array.isArrayNonEmpty(past)
			? [{key: 'past', legs: Array.map(past, flight => legOf([flight], 0, now, Option.none(), options)), title: 'Past'}]
			: [])
	]
	// The first day's leg still to arrive, or the one that will not go.
	const next = pipe(
		Array.head(days),
		Option.map(day => day[legIndexOf(day, now)] ?? Array.headNonEmpty(day)),
		Option.map(flight => nextOf(flight, now, documents, options))
	)
	return {
		coming: coming.length,
		count: HashSet.size(active) + past.length,
		latest: Array.isArrayEmpty(coming) ? Array.findFirst(past, flight => !cancelledOf(flight)) : Option.none<Flight>(),
		next,
		sections
	}
}
