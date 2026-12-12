import {Array, DateTime, Function, HashMap, Option, Record, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {troubleOf} from './shared.ts'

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
	postOf,
	routeOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {delayOf} from '#journey/shared.ts'

export type Leg = ReturnType<typeof legOf>

// What the row says after the number, one fact at most: why the leg is wrong, else, until it arrives, its delay or where it is boarded.
function noteOf(flight: Flight, now: DateTime.Utc) {
	const problem = troubleOf(flight, now)
	const going = !arrived(flight, now)
	const late = going && delayOf(flight) >= 5
	return {
		note: Option.firstSomeOf([
			Option.map(problem, issue => issue.reason),
			Option.liftPredicate(`Delayed ${delayOf(flight)} min`, () => late),
			pipe(
				gateAt(flight, now).current,
				Option.filter(() => going),
				Option.map(post => `${postOf(flight)} ${post}`)
			)
		]),
		status: pipe(
			problem,
			Option.map(issue => issue.status),
			Option.orElse(() => Option.liftPredicate('warning' as const, () => late))
		)
	}
}

// A leg as the list names it: its cities, then when it leaves and arrives, its number and the one fact worth a glance, so the pass need not open; the way it travels, coloured only when something is wrong with it; and, while it is still ahead, the ticket a swipe opens.
function legOf(flight: Flight, now: DateTime.Utc, ticket: Option.Option<FlightDocument['id']>) {
	const found = noteOf(flight, now)
	return {
		id: flight.id,
		name: routeOf(flight),
		status: found.status,
		subtitle: line([
			Option.some(`${clockIn(departureOf(flight), flight.from.timeZone)}–${arrivalClockOf(flight)}`),
			Option.some(titleOf(flight)),
			found.note
		]),
		symbol: MODE_SYMBOLS[flight.mode],
		ticket
	}
}

// A coming day as a traveller says it: “Today”, “Tomorrow”, else “Sun 13 Dec”, at the place the day's first leg leaves.
function dayWords(flight: Flight, now: DateTime.Utc, date: string) {
	const ahead = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (ahead === 0) return 'Today'
	if (ahead === 1) return 'Tomorrow'
	return date
}

// The flight the day goes on to after this one.
export function onwardOf(flight: Flight, flights: FlightList) {
	const journey = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	return pipe(
		journey,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0)),
		index => Array.get(journey, index + 1)
	)
}

export type Itinerary = ReturnType<typeof itinerary>

// The trips list: each day's coming legs under the departure's day, a cancelled, diverted or stale one in its own day, then the past ones. Each section keeps its date as its id, so a day turning into “Today” redraws its title, not its rows.
export function itinerary(flights: FlightList, now: DateTime.Utc, documents: readonly FlightDocument[]) {
	const coming = comingOf(flights, now)
	// Each leg's first ticket: the later entries overwrite, so the list is read from its end.
	const tickets = HashMap.fromIterable(Array.map(Array.reverse(documents), doc => [doc.flightId, doc.id] as const))
	const days = pipe(
		coming,
		Array.groupBy(flight =>
			DateTime.format(departureOf(flight), {
				day: 'numeric',
				locale: 'en-GB',
				month: 'short',
				timeZone: flight.from.timeZone,
				weekday: 'short'
			})
		),
		Record.toEntries,
		Array.map(day => ({key: day[0], legs: day[1], title: dayWords(Array.headNonEmpty(day[1]), now, day[0])}))
	)
	const past = pastOf(flights, now)
	const sections = Array.map(
		[
			...days,
			...Option.toArray(
				Option.liftPredicate({key: 'past', legs: past, title: 'Past'}, () => Array.isArrayNonEmpty(past))
			)
		],
		section => ({
			key: section.key,
			legs: Array.map(section.legs, flight =>
				legOf(flight, now, section.key === 'past' ? Option.none() : HashMap.get(tickets, flight.id))
			),
			title: section.title
		})
	)
	return {
		coming: coming.length,
		count: coming.length + past.length,
		latest: Array.isArrayEmpty(coming) ? Array.findFirst(past, flight => !cancelledOf(flight)) : Option.none<Flight>(),
		sections
	}
}
