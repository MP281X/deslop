import {Array, DateTime, Function, Option, Record, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {troubleOf} from './shared.ts'

import {comingOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightList} from '#flights/contract.ts'
import {departureOf, line, routeOf, titleOf} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'

export type Leg = ReturnType<typeof legOf>

// A leg as the list names it: its cities, its number with why it is wrong when it is, the way it travels and when it leaves.
function legOf(flight: Flight, now: DateTime.Utc) {
	const problem = troubleOf(flight, now)
	return {
		clock: clockIn(departureOf(flight), flight.from.timeZone),
		id: flight.id,
		name: routeOf(flight),
		number: line([Option.some(titleOf(flight)), Option.map(problem, issue => issue.reason)]),
		status: Option.map(problem, issue => issue.status),
		symbol: MODE_SYMBOLS[flight.mode]
	}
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

// The trips list: the coming legs that need him first, then each day's under the departure airport's date, then the past ones. A saved board says so on its first heading.
export function itinerary(flights: FlightList, now: DateTime.Utc, options: {readonly local: boolean}) {
	const coming = comingOf(flights, now)
	const asked = Array.filter(coming, flight => Option.isSome(troubleOf(flight, now)))
	const days = pipe(
		Array.filter(coming, flight => Option.isNone(troubleOf(flight, now))),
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
		Array.map(day => ({key: day[0], legs: day[1], title: day[0]}))
	)
	const past = pastOf(flights, now)
	const sections = Array.map(
		[
			...Option.toArray(
				Option.liftPredicate({key: 'answer', legs: asked, title: ''}, () => Array.isArrayNonEmpty(asked))
			),
			...days,
			...Option.toArray(
				Option.liftPredicate({key: 'past', legs: past, title: 'Past'}, () => Array.isArrayNonEmpty(past))
			)
		],
		(section, index) => ({
			key: section.key,
			legs: Array.map(section.legs, flight => legOf(flight, now)),
			title:
				options.local && index === 0
					? line([Option.some('Not current'), Option.liftPredicate(section.title, title => title !== '')])
					: section.title
		})
	)
	return {count: coming.length + past.length, sections}
}
