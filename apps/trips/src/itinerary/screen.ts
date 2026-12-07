import {Array, DateTime, Function, HashSet, MutableHashMap, Option, Record, Schema, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {SFSymbol, Selection, SymbolName} from '@deslop/components/model'
import type {RowData} from '@deslop/components/row'
import {clockIn, isSameDay} from '@deslop/runtime/shared/format'

import {changeHero, changeWords, departureTimes, heroOf, inSpan, nextHero, troubleOf} from './shared.ts'
import type {Hero} from './shared.ts'

import {dateOf, flightIndex, journeyOf, pastOf, tripsOf} from '#connections/shared.ts'
import {PlaceCode, TravelMinutes} from '#flights/contract.ts'
import type {Flight, FlightId, FlightList, TravelTime} from '#flights/contract.ts'
import {
	airborneReportExpired,
	airportByOf,
	arrivalClockOf,
	arrivalOf,
	cityOf,
	departureOf,
	gateAt,
	labelled,
	line,
	routeOf,
	shortRouteOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {spanLabel, stepOf} from '#journey/shared.ts'

const rowDates = MutableHashMap.empty<string, Intl.DateTimeFormat>()

export type FlightRow = ReturnType<typeof row>

// A time that moved: what it was, struck through, and what it is now.
export function movedOf(was: Option.Option<string>, current: Option.Option<string>) {
	return Option.map(Option.all({current, was}), times => ({current: times.current, was: times.was}))
}

export type RowOptions = {
	readonly glyph?: SymbolName
	// A leg as the iPhone's list names it: its cities, the way it travels and when it leaves.
	readonly leg?: {readonly clock: string; readonly name: string; readonly symbol: SFSymbol}
	readonly moved?: Option.Option<{current: string; was: string}>
	readonly muted?: boolean
	readonly problem?: RowData['problem']
	readonly short?: string
	readonly target?: FlightId
}

export function row(id: string, title: string, muted: string, value: Option.Option<string>, options: RowOptions = {}) {
	return {
		glyph: Option.fromUndefinedOr(options.glyph),
		item: {
			id,
			line: muted,
			overline: Option.none(),
			problem: options.problem ?? Option.none(),
			summary: Option.none<string>(),
			title,
			trailing: value
		} satisfies RowData,
		leg: Option.fromUndefinedOr(options.leg),
		moved: options.moved ?? Option.none(),
		muted: options.muted === true,
		short: Option.fromUndefinedOr(options.short),
		target: Option.fromUndefinedOr(options.target)
	}
}

// Opens a flight in place of the one open, or, from a connection, over it so Back returns to it.
export function selectFlight(
	screen: {readonly connect: View.Part<string, [event: string, id: string]>; readonly selection: Selection},
	id: FlightId,
	options: {connection: boolean}
): Selection['select'] {
	if (options.connection) return (el, event) => screen.connect(el, event, id)
	return (el, event) => screen.selection.select(el, event, id)
}

// A flight as a row: its route and, muted, the flight, the date and the time; at the trailing edge how long until it leaves, for the next one, or how long it flies.
function bookedRow(flight: Flight, now: DateTime.Utc, options: {glyph: SymbolName; past?: boolean; soon?: boolean}) {
	const times = departureTimes(flight)
	const key = `${flight.from.timeZone}/${options.past === true}`
	const flies = spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))
	const leaves =
		options.soon === true && DateTime.isGreaterThan(departureOf(flight), now)
			? inSpan(DateTime.distance(now, departureOf(flight)))
			: flies
	// The weekday goes with the date of a flight still to come.
	const dated = pipe(
		rowDates,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const format = new Intl.DateTimeFormat('en-GB', {
				day: 'numeric',
				month: 'short',
				timeZone: flight.from.timeZone,
				...(options.past !== true && {weekday: 'short'})
			})
			MutableHashMap.set(rowDates, key, format)
			return format
		}),
		format => DateTime.formatIntl(departureOf(flight), format)
	)
	const today =
		options.past !== true &&
		isSameDay(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), now)

	return row(
		flight.id,
		routeOf(flight),
		line([
			Option.some(titleOf(flight)),
			Option.filter(labelled('gate', gateAt(flight, now).current), () => options.past !== true),
			Option.some(today ? 'Today' : dated),
			Option.filter(times.value, () => options.past !== true && Option.isNone(times.was))
		]),
		Option.some(leaves),
		{
			glyph: options.glyph,
			moved: options.past === true ? Option.none() : movedOf(times.was, times.value),
			muted: options.past === true,
			problem: troubleOf(flight, now),
			short: shortRouteOf(flight),
			target: flight.id
		}
	)
}

function directoryFlight(flight: Flight, now: DateTime.Utc, options: {readonly isPast: boolean}) {
	const route = shortRouteOf(flight)
	const problem = troubleOf(flight, now)
	const entry = row(flight.id, titleOf(flight), route, Option.none(), {
		leg: {
			clock: clockIn(departureOf(flight), flight.from.timeZone),
			name: routeOf(flight),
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

export function dayAt(flight: Flight, flights: FlightList, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const journey = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	const index = pipe(
		journey,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0))
	)
	const current = stepOf(journey, now, travel)
	const feeder = Option.getOrUndefined(Array.get(journey, index - 1))

	const common = {
		next: Option.getOrUndefined(Array.get(journey, index + 1)),
		toAirport: index === 0 && current.index === 0 && (current.phase === 'leave' || current.phase === 'airport')
	}
	if (feeder !== undefined && index > current.index) return {...common, hero: changeHero(feeder, flight)}
	if (index >= current.index) return {...common, hero: heroOf(journey, current, now, travel)}
	if (airborneReportExpired(flight, now)) {
		return {...common, hero: heroOf([flight], stepOf([flight], now, travel), now, travel)}
	}
	return {
		...common,
		hero: {
			label: 'Landed in',
			pending: false,
			problem: Option.none(),
			right: `at ${arrivalClockOf(flight)}`,
			value: cityOf(flight.to),
			was: Option.none()
		} satisfies Hero
	}
}

export type Itinerary = ReturnType<typeof itinerary>

export function itinerary(flights: FlightList, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const trips = tripsOf(flights, now)
	const coming = Array.isReadonlyArrayNonEmpty(trips)
	const past = pastOf(flights, now)
	const first = Option.getOrUndefined(Option.flatMap(Array.head(trips), trip => Array.head(trip.rows)))
	const next = nextHero(flights, now, travel)
	// Whether a flight ends its day of flying, which is where it arrives.
	const journeyEnds = coming
		? HashSet.fromIterable(Array.map(flightIndex(flights).journeys, journey => Array.lastNonEmpty(journey).id))
		: HashSet.empty<FlightId>()
	return {
		airport: pipe(
			Array.head(trips),
			Option.flatMap(trip => Array.head(trip.rows)),
			Option.filter(found => dayAt(found.flight, flights, now, travel).toAirport),
			Option.map(found =>
				row(
					'airport-by',
					found.flight.mode === 'train' ? `At ${found.flight.from.name} by` : 'At the airport by',
					found.flight.mode === 'train' ? 'A quarter of an hour before departure' : 'An hour before departure',
					Option.some(clockIn(airportByOf(found.flight), found.flight.from.timeZone)),
					{glyph: 'location'}
				)
			)
		),
		coming,
		// The directory names services, not steps. Its heading uses the departure airport's date.
		directory: [
			...pipe(
				trips,
				Array.flatMap(trip => Array.map(trip.rows, leg => leg.flight)),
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
			...Array.match(past, {
				onEmpty: Array.empty,
				onNonEmpty: pastFlights => [
					{name: 'Past', rows: Array.map(pastFlights, flight => directoryFlight(flight, now, {isPast: true}))}
				]
			})
		],
		hero: next,
		past: Array.map(past, flight => bookedRow(flight, now, {glyph: 'airplane', past: true})),
		trips: Array.map(trips, trip => ({
			name: trip.name,
			rows: Array.flatMap(trip.rows, found => [
				...Option.toArray(
					Option.map(found.feeder, from => {
						const change = changeWords(from, found.flight)

						return row(`${found.flight.id}-change`, change.label, '', Option.none(), {
							glyph: 'clock',
							problem: Option.all({reason: change.was, status: Option.some('warning' as const)})
						})
					})
				),
				bookedRow(found.flight, now, {
					glyph: HashSet.has(journeyEnds, found.flight.id)
						? ('airplane.arrival' as const)
						: ('airplane.departure' as const),
					soon: first?.flight.id === found.flight.id
				})
			])
		}))
	}
}

export type TravelQuestion = typeof TravelQuestion.Type

// The airport or station whose time to it is asked, by its code and as named, and the time saved for it, if any.
export const TravelQuestion = Schema.Struct({
	airport: PlaceCode,
	minutes: Schema.OptionFromUndefinedOr(TravelMinutes),
	place: Schema.String,
	train: Schema.Boolean
})

// What the saved time sets, under the picker.
export function travelCaption(question: TravelQuestion) {
	if (question.train) {
		return `Trips tells you when to leave for trains from ${question.place}: a quarter of an hour before departure at the station, less this trip.`
	}
	return `Trips tells you when to leave for flights from ${question.airport}: an hour before departure at the airport, less this trip.`
}
