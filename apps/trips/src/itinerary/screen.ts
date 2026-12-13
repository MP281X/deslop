import {Array, DateTime, Function, HashMap, HashSet, Option, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {boardingPost, changeWords, stationChange, troubleOf} from './shared.ts'

import {comingOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightList} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrived,
	cancelledOf,
	daysBetween,
	departureOf,
	gateAt,
	line,
	routeOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {delayOf, legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

export type Leg = ReturnType<typeof legOf>

function legOf(day: Journey, index: number, now: DateTime.Utc, ticket: Option.Option<FlightDocument['id']>) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const problem = troubleOf(flight, now)
	const going = !arrived(flight, now)
	const late = going && delayOf(flight) >= 5
	const changed = going && Option.isSome(gateAt(flight, now).previous)
	const feeder = pipe(
		day,
		Array.get(index - 1),
		Option.filter(() => !cancelledOf(flight))
	)
	const transfer = Option.map(feeder, before => changeWords(before, flight))
	const overnight = daysBetween(
		departureOf(Array.headNonEmpty(day)),
		Array.headNonEmpty(day).from.timeZone,
		departureOf(flight),
		flight.from.timeZone
	)
	const clock = clockIn(departureOf(flight), flight.from.timeZone)
	return {
		id: flight.id,
		name: routeOf(flight),
		status: pipe(
			problem,
			Option.map(issue => issue.status),
			Option.orElse(() =>
				Option.liftPredicate(
					'warning' as const,
					() => late || changed || Option.exists(transfer, change => change.tight)
				)
			)
		),
		subtitle: line([
			Option.some(`${clock}${overnight > 0 ? ` +${overnight}` : ''}–${arrivalClockOf(flight)}`),
			Option.some(titleOf(flight)),
			Option.map(problem, issue => issue.reason),
			Option.filter(boardingPost(flight, now), () => going && !cancelledOf(flight)),
			Option.liftPredicate(`+${delayOf(flight)} min`, () => late),
			Option.liftPredicate('Scheduled', () => flight.mode === 'bus' && !cancelledOf(flight))
		]),
		symbol: MODE_SYMBOLS[flight.mode],
		ticket,
		transfer: Option.map(transfer, change =>
			line([Option.some(change.label), Option.flatMap(feeder, before => stationChange(before, flight))])
		)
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

export function positionOf(flight: Flight, flights: FlightList) {
	const day = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	const index = pipe(
		day,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0))
	)
	return {day, index, next: Array.get(day, index + 1)}
}

export type Itinerary = ReturnType<typeof itinerary>

// Keep the complete connection, including legs already travelled, until the last leg moves into Past.
export function itinerary(flights: FlightList, now: DateTime.Utc, documents: readonly FlightDocument[]) {
	const coming = comingOf(flights, now)
	const tickets = HashMap.fromIterable(Array.map(Array.reverse(documents), doc => [doc.flightId, doc.id] as const))
	const days = pipe(
		coming,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const active = HashSet.fromIterable(Array.flatMap(days, day => Array.map(day, flight => flight.id)))
	const past = Array.filter(pastOf(flights, now), flight => !HashSet.has(active, flight.id))
	const sections = [
		...Array.map(days, day => {
			const first = Array.headNonEmpty(day)
			const label = dayWords(first, now)
			return {
				key: first.id,
				legs: Array.map(day, (flight, index) => legOf(day, index, now, HashMap.get(tickets, flight.id))),
				title: day.length === 1 ? label : `${label} · Leg ${legIndexOf(day, now) + 1} of ${day.length}`
			}
		}),
		...(Array.isArrayNonEmpty(past)
			? [{key: 'past', legs: Array.map(past, flight => legOf([flight], 0, now, Option.none())), title: 'Past'}]
			: [])
	]
	return {
		coming: coming.length,
		count: HashSet.size(active) + past.length,
		latest: Array.isArrayEmpty(coming) ? Array.findFirst(past, flight => !cancelledOf(flight)) : Option.none<Flight>(),
		sections
	}
}
