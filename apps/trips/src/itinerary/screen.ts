import {Array, Boolean, DateTime, Function, HashSet, MutableHashMap, Option, Record, Schema, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {Absent, RowData, Selection, SymbolName} from '@deslop/components/model'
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
import {spanLabel, stepOf} from '#journey/shared.ts'

const rowDates = MutableHashMap.empty<string, Intl.DateTimeFormat>()

export type FlightRow = ReturnType<typeof row>

// A time that moved: what it was, struck through, and what it is now.
export function movedOf(was: Option.Option<string>, current?: string) {
	if (current === undefined) return undefined
	return Option.getOrUndefined(Option.map(was, previous => ({current, was: previous})))
}

export function row(
	id: string,
	title: string,
	muted: string,
	value?: string,
	options?: {
		glyph?: SymbolName
		moved?: {current: string; was: string} | Absent
		muted?: boolean
		problem?: RowData['problem']
		short?: string
		target?: FlightId
	}
) {
	return {
		glyph: options?.glyph,
		item: {id, line: muted, problem: options?.problem, title, trailing: value} satisfies RowData,
		moved: options?.moved,
		muted: options?.muted === true,
		short: options?.short,
		target: options?.target
	}
}

// Opens a flight in place of the one open, or, from a connection, over it so Back returns to it.
export function selectFlight(
	screen: {readonly connect: View.Part<string, [event: string, id: string]>; readonly selection: Selection},
	id: FlightId,
	connection: boolean
): Selection['select'] {
	if (connection) return (el, event) => screen.connect(el, event, id)
	return (el, event) => screen.selection.select(el, event, id)
}

// A flight as a row: its route and, muted, the flight, the date and the time; at the trailing edge how long until it leaves, for the next one, or how long it flies.
function bookedRow(flight: Flight, now: DateTime.Utc, options: {glyph: SymbolName; past?: boolean; soon?: boolean}) {
	const times = departureTimes(flight)
	const zone = flight.from.timeZone

	const flies = spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))
	const leaves = Boolean.match(options.soon === true && DateTime.isGreaterThan(departureOf(flight), now), {
		onFalse: Function.constant(flies),
		onTrue: () => inSpan(DateTime.distance(now, departureOf(flight)))
	})

	return row(
		flight.id,
		routeOf(flight),
		line([
			Option.some(titleOf(flight)),
			Option.filter(labelled('gate', gateAt(flight, now).current), () => options.past !== true),
			Option.some(
				Boolean.match(
					options.past !== true && isSameDay(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: zone}), now),
					{
						onFalse: () => {
							const at = departureOf(flight)
							const past = options.past === true
							const key = `${zone}/${past}`
							return pipe(
								rowDates,
								MutableHashMap.get(key),
								Option.getOrElse(() => {
									const format = new Intl.DateTimeFormat('en-GB', {
										day: 'numeric',
										month: 'short',
										timeZone: zone,
										...(!past && {weekday: 'short'})
									})
									MutableHashMap.set(rowDates, key, format)
									return format
								}),
								format => DateTime.formatIntl(at, format)
							)
						},
						onTrue: Function.constant('Today')
					}
				)
			),
			Option.filter(times.value, () => options.past !== true && Option.isNone(times.was))
		]),
		leaves,
		{
			glyph: options.glyph,
			moved: Boolean.match(options.past === true, {
				onFalse: () => movedOf(times.was, Option.getOrUndefined(times.value)),
				onTrue: Function.constUndefined
			}),
			muted: options.past === true,
			problem: Option.getOrUndefined(troubleOf(flight, now)),
			short: shortRouteOf(flight),
			target: flight.id
		}
	)
}

function directoryFlight(flight: Flight, now: DateTime.Utc, isPast: boolean) {
	const route = shortRouteOf(flight)
	const problem = Option.getOrUndefined(troubleOf(flight, now))
	const entry = row(flight.id, titleOf(flight), route, undefined, {
		muted: isPast,
		problem: pipe(
			Option.fromUndefinedOr(problem),
			Option.map(issue => ({...issue, reason: route})),
			Option.getOrUndefined
		),
		target: flight.id
	})
	return {
		...entry,
		item: {
			...entry.item,
			summary: Boolean.match(problem?.status === 'error', {
				onFalse: () => Boolean.match(isPast, {onFalse: () => problem?.reason, onTrue: () => dateOf(flight)}),
				onTrue: () => problem?.reason
			})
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
	const next = Option.getOrUndefined(nextHero(flights, now, travel))
	// Whether a flight ends its day of flying, which is where it arrives.
	const journeyEnds = Boolean.match(coming, {
		onFalse: HashSet.empty<FlightId>,
		onTrue: () =>
			HashSet.fromIterable(Array.map(flightIndex(flights).journeys, journey => Array.lastNonEmpty(journey).id))
	})
	return {
		airport: Option.getOrUndefined(
			pipe(
				Array.head(trips),
				Option.flatMap(trip => Array.head(trip.rows)),
				Option.filter(found => dayAt(found.flight, flights, now, travel).toAirport),
				Option.map(found =>
					row(
						'airport-by',
						Boolean.match(found.flight.mode === 'train', {
							onFalse: Function.constant('At the airport by'),
							onTrue: () => `At ${found.flight.from.name} by`
						}),
						Boolean.match(found.flight.mode === 'train', {
							onFalse: Function.constant('An hour before departure'),
							onTrue: Function.constant('A quarter of an hour before departure')
						}),
						clockIn(airportByOf(found.flight), found.flight.from.timeZone),
						{glyph: 'location'}
					)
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
				Array.map(group => ({name: group[0], rows: Array.map(group[1], flight => directoryFlight(flight, now, false))}))
			),
			...Array.match(past, {
				onEmpty: Array.empty,
				onNonEmpty: pastFlights => [
					{name: 'Past', rows: Array.map(pastFlights, flight => directoryFlight(flight, now, true))}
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

						const reason = Option.getOrUndefined(change.was)
						return row(`${found.flight.id}-change`, change.label, '', undefined, {
							glyph: 'clock',
							problem: Boolean.match(reason === undefined, {
								onFalse: () => ({reason: reason ?? '', status: 'warning' as const}),
								onTrue: Function.constUndefined
							})
						})
					})
				),
				bookedRow(found.flight, now, {
					glyph: pipe(
						journeyEnds,
						HashSet.has(found.flight.id),
						Boolean.match({
							onFalse: Function.constant('airplane.departure' as const),
							onTrue: Function.constant('airplane.arrival' as const)
						})
					),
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
	minutes: Schema.UndefinedOr(TravelMinutes),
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
