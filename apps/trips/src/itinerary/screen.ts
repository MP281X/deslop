import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {clockIn} from '@deslop/components/format'

import {aheadOf, bookedPlaces, boardingPost, stationChange, troubleOf} from './shared.ts'
import type {ProblemStatus} from './shared.ts'

import {comingOf, dateOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightList} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	gateAt,
	lastKnownGate,
	line,
	titleOf
} from '#flights/shared.ts'
import {changeOf, delayOf} from '#journey/shared.ts'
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

// Durations use real instants, including across midnight, time zones and clock changes.
export function travelTime(span: Duration.Duration) {
	const minutes = Number.max(0, Number.round(Duration.toMinutes(span), 0))
	if (minutes === 0 && Duration.isPositive(span)) return '<1 min'
	return minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} h ${String.padStart(`${Number.remainder(minutes, 60)}`, 2, '0')} min`
}

export function changeLine(before: Flight, flight: Flight, now: DateTime.Utc, options: {readonly current?: boolean}) {
	const station = stationChange(before, flight)
	const platforms = pipe(
		Option.all({from: Option.flatMap(before.live, Struct.get('arrivalPlatform')), to: gateAt(flight, now).current}),
		Option.filter(
			() =>
				before.mode === 'train' && flight.mode === 'train' && options.current !== false && !gateAt(before, now).stale
		),
		Option.map(posts => `platform ${posts.from} → ${posts.to}`)
	)
	return pipe(
		changeOf(before, flight),
		Option.filter(change => Duration.isPositive(change.now)),
		Option.match({
			onNone: () => ({text: 'Connection at risk', tight: true}),
			onSome: change => ({
				text: line([
					Option.some('Change'),
					Option.some(travelTime(change.now)),
					Option.orElse(station, () => platforms)
				]),
				tight: change.tight
			})
		})
	)
}

export function endpoint(flight: Flight, place: Flight['from']) {
	return flight.mode === 'flight' ? Option.getOrElse(place.code, () => place.name) : place.name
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
	const transfer = pipe(
		day,
		Array.get(Number.decrement(index)),
		Option.filter(() => !cancelledOf(flight)),
		Option.map(before => changeLine(before, flight, now, options))
	)
	const overnight = daysBetween(
		departureOf(Array.headNonEmpty(day)),
		Array.headNonEmpty(day).from.timeZone,
		departureOf(flight),
		flight.from.timeZone
	)
	const from = endpoint(flight, flight.from)
	const to = endpoint(flight, flight.to)
	const last = lastKnownGate(flight, now, options)
	const post = Option.filter(
		boardingPost(flight, now, options),
		() => going && !cancelledOf(flight) && Option.isNone(last)
	)
	const number = titleOf(flight)

	const ahead = aheadOf(flight, now)
	return {
		ahead,
		arrived: !going && !cancelledOf(flight),
		arrives: arrivalClockOf(flight),
		changed,
		departs: `${clockIn(departureOf(flight), flight.from.timeZone)}${overnight > 0 ? ` +${overnight}` : ''}`,
		duration: travelTime(DateTime.distance(departureOf(flight), arrivalOf(flight))),
		from,
		id: flight.id,
		// What went wrong with the leg, else its delay, said beside it.
		issue: Option.firstSomeOf([
			Option.map(
				last,
				found =>
					({status: 'warning', text: `${found.label} ${found.value} · checked ${found.checked}`}) satisfies LegNotice
			),
			Option.map(problem, issue => ({status: issue.status, text: issue.reason}) satisfies LegNotice),
			Option.liftPredicate({status: 'warning', text: `+${delayOf(flight)} min`} satisfies LegNotice, () => late)
		]),
		mode: flight.mode,
		name: `${from} → ${to}`,
		number,
		post,
		ticket,
		to,
		transfer,
		wait: pipe(
			now,
			DateTime.distance(departureOf(flight)),
			travelTime,
			Option.liftPredicate(() => ahead && !cancelledOf(flight))
		)
	}
}

function dayWords(flight: Flight, now: DateTime.Utc) {
	const ahead = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (ahead === 0) return 'Today'
	if (ahead === 1) return 'Tomorrow'
	return dateOf(flight)
}

export function legKind(day: Journey) {
	const mode = Array.headNonEmpty(day).mode
	return Array.every(day, flight => flight.mode === mode) ? mode : 'leg'
}

function journeySection(
	day: Journey,
	now: DateTime.Utc,
	tickets: HashMap.HashMap<Flight['id'], FlightDocument['id']>,
	options: {readonly current?: boolean}
) {
	const first = Array.headNonEmpty(day)
	const last = Array.lastNonEmpty(day)
	const kind = legKind(day)
	const from = cityOf(first.from)
	const to = cityOf(last.to)
	const plural = kind === 'bus' ? 'buses' : `${kind}s`
	return {
		count: `${day.length} ${day.length === 1 ? kind : plural}`,
		duration: travelTime(DateTime.distance(departureOf(first), arrivalOf(last))),
		key: first.id,
		legs: Array.map(day, (flight, index) => legOf(day, index, now, HashMap.get(tickets, flight.id), options)),
		route: from === to ? `${first.from.name} → ${last.to.name}` : `${from} → ${to}`,
		title: dayWords(first, now)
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
	const history = pipe(
		past,
		Array.map(leg => Option.getOrElse(journeyOf(flights, leg), () => [leg] as const)),
		Array.dedupe
	)
	const sections = Array.map([...days, ...history], day => journeySection(day, now, tickets, options))
	const next = pipe(
		sections,
		Array.flatMap(Struct.get('legs')),
		Array.findFirst(leg => Option.isSome(leg.wait)),
		Option.flatMap(leg => Option.map(leg.wait, wait => ({...leg, wait})))
	)
	return {
		coming: coming.length,
		count: HashSet.size(active) + past.length,
		latest: Array.isArrayEmpty(coming) ? Array.findFirst(past, flight => !cancelledOf(flight)) : Option.none<Flight>(),
		next,
		sections
	}
}
