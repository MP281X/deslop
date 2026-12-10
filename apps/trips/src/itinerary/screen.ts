import {Array, DateTime, Function, Option, Record, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import type {RowData} from '@deslop/components/row'

import {troubleOf} from './shared.ts'

import {comingOf, dateOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightId, FlightList} from '#flights/contract.ts'
import {departureOf, routeOf, shortRouteOf, titleOf} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'

export type FlightRow = ReturnType<typeof row>

export type RowOptions = {
	// A leg as the list names it: its cities, its flight or train number, the way it travels and when it leaves.
	readonly leg?: {readonly clock: string; readonly name: string; readonly number: string; readonly symbol: SFSymbol}
	readonly muted?: boolean
	readonly problem?: RowData<string>['problem']
	readonly target?: FlightId
}

export function row<Id extends string>(
	id: Id,
	title: string,
	muted: string,
	value: Option.Option<string>,
	options: RowOptions = {}
) {
	return {
		item: {
			id,
			line: muted,
			overline: Option.none(),
			problem: options.problem ?? Option.none(),
			summary: Option.none<string>(),
			title,
			trailing: value
		} satisfies RowData<Id>,
		leg: Option.fromUndefinedOr(options.leg),
		muted: options.muted === true,
		target: Option.fromUndefinedOr(options.target)
	}
}

function directoryFlight(flight: Flight, now: DateTime.Utc, options: {readonly isPast: boolean}) {
	const route = shortRouteOf(flight)
	const problem = troubleOf(flight, now)
	const number = titleOf(flight)
	const entry = row(flight.id, number, route, Option.none(), {
		leg: {
			clock: clockIn(departureOf(flight), flight.from.timeZone),
			name: routeOf(flight),
			number,
			symbol: MODE_SYMBOLS[flight.mode]
		},
		muted: options.isPast,
		problem: Option.map(problem, issue => ({...issue, reason: route})),
		target: flight.id
	})
	return {
		...entry,
		item: {
			...entry.item,
			summary:
				!Option.exists(problem, issue => issue.status === 'error') && options.isPast
					? Option.some(dateOf(flight))
					: Option.map(problem, issue => issue.reason)
		}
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

export function itinerary(flights: FlightList, now: DateTime.Utc) {
	return {
		// The directory names services, not steps. Its heading uses the departure airport's date.
		directory: [
			...pipe(
				comingOf(flights, now),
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
				Array.map(group => ({
					name: group[0],
					rows: Array.map(group[1], flight => directoryFlight(flight, now, {isPast: false}))
				}))
			),
			...Array.match(pastOf(flights, now), {
				onEmpty: Array.empty,
				onNonEmpty: pastFlights => [
					{name: 'Past', rows: Array.map(pastFlights, flight => directoryFlight(flight, now, {isPast: true}))}
				]
			})
		]
	}
}
