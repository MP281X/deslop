import {Subscription} from '@effect/ui'

import {
	Array,
	Boolean,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	pipe
} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {Absent, RowData, SymbolName, ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {clockIn, isSameDay} from '@deslop/runtime/shared/format'

import {changeHero, changeWords, departureTimes, heroOf, inSpan, nextHero, troubleOf} from './shared.ts'
import type {Hero} from './shared.ts'

import {flightIndex, journeyOf, pastOf, tripsOf} from '#connections/shared.ts'
import {PlaceCode, TravelTime} from '#flights/contract.ts'
import type {Board, Flight, FlightId, FlightList, TravelMinutes} from '#flights/contract.ts'
import {
	TRAVEL_CHOICES,
	airborneReportExpired,
	airportByOf,
	arrivalClockOf,
	arrivalOf,
	bookedOf,
	cancelledOf,
	cityOf,
	departureOf,
	directionsTo,
	gateAt,
	labelled,
	line,
	rideTo,
	routeOf,
	titleOf,
	travelLabel,
	travelTo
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

// An airport's code, or its city when the ticket names none.
export function codeOf(place: Flight['from']) {
	return Option.getOrElse(place.code, () => cityOf(place))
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
			short: `${codeOf(flight.from)} → ${codeOf(flight.to)}`,
			target: flight.id
		}
	)
}

export function airportByRow(flight: Flight) {
	return row(
		'airport-by',
		'At the airport by',
		'An hour before departure',
		clockIn(airportByOf(flight), flight.from.timeZone),
		{glyph: 'location'}
	)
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
				Option.map(found => airportByRow(found.flight))
			)
		),
		coming,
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

export const TravelQuestion = Schema.Struct({airport: PlaceCode, city: Schema.String})

export function travelQuestion(board: Board, now: DateTime.Utc, asked: readonly PlaceCode[]) {
	return pipe(
		flightIndex(board.flights).journeys,
		Array.findFirst(journey =>
			pipe(
				journey[0].from.code,
				Option.filter(airport => !Array.contains(asked, airport)),
				Option.filter(() => !cancelledOf(journey[0]) && DateTime.isLessThan(now, airportByOf(journey[0]))),
				Option.filter(() => Option.isNone(travelTo(journey[0], board.travel))),
				Option.map(airport => ({airport, city: cityOf(journey[0].from)}))
			)
		),
		Option.getOrUndefined
	)
}

export class AirportPrompt extends Context.Service<
	AirportPrompt,
	{
		readonly ready: Effect.Effect<void>
		readonly ask: (question: TravelQuestion) => Effect.Effect<Option.Option<TravelMinutes>>
	}
>()('@deslop/trips/itinerary/screen/AirportPrompt') {}

export function travelPrompts<M>(
	message: {offer: (question: TravelQuestion) => M; answer: (row?: TravelTime) => M},
	active?: TravelQuestion,
	next?: TravelQuestion
) {
	const question = active ?? next
	if (question === undefined) return undefined
	// Keep the answering subscription even when the board changes under an open alert.
	const stage = Boolean.match(active === undefined, {
		onFalse: Function.constant('answer'),
		onTrue: Function.constant('offer')
	})
	return Subscription.make('airport-travel', `${stage}:${question.airport}`, () =>
		Stream.unwrap(
			Effect.map(
				Effect.serviceOption(AirportPrompt),
				Option.match({
					onNone: () => Stream.empty,
					onSome: host => {
						if (active === undefined) return Stream.fromEffect(Effect.as(host.ready, message.offer(question)))
						return Stream.fromEffect(
							Effect.map(
								host.ask(active),
								Option.match({
									onNone: () => message.answer(),
									onSome: minutes => message.answer(TravelTime.make({airport: active.airport, minutes}))
								})
							)
						)
					}
				})
			)
		)
	)
}

function airportMenu<M>(
	flight: Flight,
	travel: readonly TravelTime[],
	pending: boolean,
	press: {time: (row: TravelTime) => M; url: (value: string) => M}
) {
	const saved = Option.map(travelTo(flight, travel), Duration.toMinutes)
	const times = pipe(
		flight.from.code,
		Option.map(airport =>
			pipe(
				Array.dedupe([...TRAVEL_CHOICES, ...Option.toArray(saved)]),
				Array.sort(Number.Order),
				Array.map(minutes => ({
					checked: Option.contains(saved, minutes),
					disabled: pending,
					id: `airport-${minutes}`,
					label: travelLabel(minutes),
					onPress: press.time(TravelTime.make({airport, minutes}))
				}))
			)
		),
		Option.getOrElse(Array.empty<ToolbarMenuItem & {onPress: M}>)
	)
	if (!bookedOf(flight)) return times
	return [
		...times,
		{id: 'directions', label: 'Directions', onPress: press.url(directionsTo(flight.from))},
		...Option.toArray(Option.map(rideTo(flight.from), url => ({id: 'ride', label: 'Ride', onPress: press.url(url)})))
	] satisfies readonly (ToolbarMenuItem & {onPress: M})[]
}

type ToolbarItem<M> = {action: ToolbarAction; messages: readonly {id: string; onPress: M}[]}

export function toolbarButton<M>(action: ToolbarAction, onPress: M) {
	return {action, messages: [{id: action.id, onPress}]} satisfies ToolbarItem<M>
}

export function airportAction<M>(
	flight: Flight,
	travel: readonly TravelTime[],
	pending: boolean,
	press: Parameters<typeof airportMenu<M>>[3]
) {
	const menu = airportMenu(flight, travel, pending, press)
	if (Array.isReadonlyArrayEmpty(menu)) return []
	return [
		{
			action: {
				id: 'airport',
				label: 'Airport travel',
				menu: Array.map(menu, item => ({
					...(Predicate.hasProperty(item, 'checked') && {checked: item.checked}),
					...(Predicate.hasProperty(item, 'disabled') && {disabled: item.disabled}),
					id: item.id,
					label: item.label
				})),
				symbol: 'location'
			},
			messages: menu
		} satisfies ToolbarItem<M>
	]
}

export function deleteAction<M>(flight: Flight, pending: boolean, press: (id: FlightId) => M) {
	return {
		action: {disabled: pending, id: 'more', label: 'More', menu: [deleteItem('delete', pending)], symbol: 'ellipsis'},
		messages: [{id: 'delete', onPress: press(flight.id)}]
	} satisfies ToolbarItem<M>
}
