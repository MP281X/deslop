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

import type {Absent, RowData, SymbolName, ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {clockIn, isSameDay} from '@deslop/runtime/shared/format'

import {
	changeHero,
	changeWords,
	dateOf,
	departureTimes,
	flightIndex,
	heroOf,
	inSpan,
	journeyOf,
	movedFrom,
	nextHero,
	pastOf,
	tripsOf,
	troubleOf
} from './shared.ts'
import type {Hero} from './shared.ts'

import {PlaceCode, TravelTime} from '#flights/contract.ts'
import type {Board, Flight, FlightId, FlightList, FlightPhase, TravelMinutes} from '#flights/contract.ts'
import {
	TRAVEL_CHOICES,
	airborneReportExpired,
	airportByOf,
	arrivalClockOf,
	arrivalOf,
	boardsAt,
	bookedOf,
	cancelledOf,
	cityOf,
	delayOf,
	departureOf,
	directionsTo,
	gateAt,
	labelled,
	line,
	rideTo,
	routeOf,
	spanLabel,
	stepOf,
	titleOf,
	travelLabel,
	travelTo,
	travellersLine
} from '#flights/shared.ts'

const PASS_PHASES: Partial<Record<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

const rowDates = MutableHashMap.empty<string, Intl.DateTimeFormat>()

export type FlightRow = ReturnType<typeof row>

// A time that moved: what it was, struck through, and what it is now.
function movedOf(was: Option.Option<string>, current?: string) {
	if (current === undefined) return undefined
	return Option.getOrUndefined(Option.map(was, previous => ({current, was: previous})))
}

function row(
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
function codeOf(place: Flight['from']) {
	return Option.getOrElse(place.code, () => cityOf(place))
}

function rowDate(at: DateTime.Utc, timeZone: string, past: boolean) {
	const key = `${timeZone}/${past}`
	return pipe(
		rowDates,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const format = new Intl.DateTimeFormat('en-GB', {
				day: 'numeric',
				month: 'short',
				timeZone,
				...(!past && {weekday: 'short'})
			})
			MutableHashMap.set(rowDates, key, format)
			return format
		}),
		format => DateTime.formatIntl(at, format)
	)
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
	function day() {
		if (options.past === true) return rowDate(departureOf(flight), zone, true)
		if (isSameDay(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: zone}), now)) return 'Today'
		return rowDate(departureOf(flight), zone, false)
	}
	return row(
		flight.id,
		routeOf(flight),
		line([
			Option.some(titleOf(flight)),
			Option.filter(labelled('gate', gateAt(flight, now).current), () => options.past !== true),
			Option.some(day()),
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

function changeRow(feeder: Flight, flight: Flight) {
	const change = changeWords(feeder, flight)

	return row(`${flight.id}-change`, change.label, '', undefined, {
		glyph: 'clock',
		problem: Option.getOrUndefined(Option.map(change.was, reason => ({reason, status: 'warning' as const})))
	})
}

function airportByRow(flight: Flight) {
	return row(
		'airport-by',
		'At the airport by',
		'An hour before departure',
		clockIn(airportByOf(flight), flight.from.timeZone),
		{glyph: 'location'}
	)
}

function dayAt(flight: Flight, flights: FlightList, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const journey = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	const index = pipe(
		journey,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0))
	)
	const current = stepOf(journey, now, travel)
	const feeder = Option.getOrUndefined(Array.get(journey, index - 1))
	function nextStep() {
		if (feeder !== undefined && index > current.index) return changeHero(feeder, flight)
		if (index >= current.index) return heroOf(journey, current, now, travel)
		if (airborneReportExpired(flight, now)) return heroOf([flight], stepOf([flight], now, travel), now, travel)
		return {
			label: 'Landed in',
			pending: false,
			problem: Option.none(),
			right: `at ${arrivalClockOf(flight)}`,
			value: cityOf(flight.to),
			was: Option.none()
		} satisfies Hero
	}
	return {
		hero: nextStep(),
		next: Option.getOrUndefined(Array.get(journey, index + 1)),
		toAirport: index === 0 && current.index === 0 && (current.phase === 'leave' || current.phase === 'airport')
	}
}

export type Itinerary = ReturnType<typeof itinerary>

// Whether a flight ends its day of flying, which is where it arrives.
function glyphOf(journeyEnds: HashSet.HashSet<FlightId>, id: FlightId) {
	return pipe(
		journeyEnds,
		HashSet.has(id),
		Boolean.match({
			onFalse: Function.constant('airplane.departure' as const),
			onTrue: Function.constant('airplane.arrival' as const)
		})
	)
}

export function itinerary(flights: FlightList, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const trips = tripsOf(flights, now)
	const coming = Array.isReadonlyArrayNonEmpty(trips)
	const past = pastOf(flights, now)
	const first = Option.getOrUndefined(Option.flatMap(Array.head(trips), trip => Array.head(trip.rows)))
	const next = Option.getOrUndefined(nextHero(flights, now, travel))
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
				...Option.toArray(Option.map(found.feeder, from => changeRow(from, found.flight))),
				bookedRow(found.flight, now, {
					glyph: glyphOf(journeyEnds, found.flight.id),
					soon: first?.flight.id === found.flight.id
				})
			])
		}))
	}
}

export type BoardingPass = ReturnType<typeof boardingPass>

export function heroStatus(hero: Hero) {
	return Option.getOrUndefined(
		Option.map(hero.problem, problem =>
			Boolean.match(problem === 'bad', {
				onFalse: Function.constant('warning' as const),
				onTrue: Function.constant('error' as const)
			})
		)
	)
}

// What the flight is doing now, with any delay beside it.
function statusOf(flight: Flight, now: DateTime.Utc) {
	const trouble = Option.getOrUndefined(troubleOf(flight, now))
	if (trouble !== undefined) return {problem: trouble.status, text: trouble.reason}
	if (Option.isNone(flight.live)) return undefined
	const phase = stepOf([flight], now, []).phase
	if (phase === 'landed') return {problem: undefined, text: 'Landed'}
	const text = PASS_PHASES[phase]
	const late = delayOf(flight)
	if (late >= 5) return {problem: 'warning' as const, text: `${text ?? 'Scheduled'} · Delayed ${late} min`}
	return {problem: undefined, text: text ?? 'On time'}
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	travel: readonly TravelTime[],
	privateDetails = true
) {
	const day = dayAt(flight, flights, now, travel)
	const gate = gateAt(flight, now).current
	const terminal = Option.flatMap(flight.live, live => live.departureTerminal)
	const seats = travellersLine(flight, traveller => traveller.seat)
	const groups = travellersLine(flight, traveller => traveller.boardingGroup)
	const boarded = Option.flatMap(flight.boardingAt, booked => movedFrom(booked, boardsAt(flight), flight.from.timeZone))
	const drive = travelTo(flight, travel)
	const late = pipe(
		flight.live,
		Option.flatMap(live => live.inboundDelay),
		Option.map(Duration.toMinutes),
		Option.filter(minutes => minutes >= 15 && day.toAirport)
	)
	const problem = troubleOf(flight, now)
	const times = departureTimes(flight)
	const lands = movedFrom(flight.arrives, arrivalOf(flight), flight.to.timeZone)
	const facts = [
		{label: 'Terminal', value: terminal},
		{label: 'Gate', value: gate},
		...Option.toArray(Option.liftPredicate({label: 'Seat', value: seats}, () => privateDetails)),
		...Option.toArray(Option.liftPredicate({label: 'Group', value: groups}, () => privateDetails))
	]
	const travellers = pipe(
		privateDetails,
		Boolean.match({onFalse: Array.empty, onTrue: () => flight.travellers}),
		Array.flatMap((traveller, index) => {
			const detail = line([labelled('Group', traveller.boardingGroup), traveller.confirmation])
			if (
				flight.travellers.length === 1 &&
				Option.isNone(traveller.name) &&
				detail === '' &&
				traveller.status !== 'cancelled'
			) {
				return []
			}
			return [
				row(
					`traveller-${index}`,
					Option.getOrElse(traveller.name, Function.constant('Traveller')),
					detail,
					Option.getOrUndefined(traveller.seat),
					{
						problem: Boolean.match(traveller.status === 'cancelled', {
							onFalse: Function.constUndefined,
							onTrue: () => ({
								reason: line([Option.some('Cancelled'), Option.liftPredicate(detail, text => text !== '')]),
								status: 'error' as const
							})
						})
					}
				)
			]
		})
	)
	return {
		airline: `${flight.airline} · ${titleOf(flight)}`,
		airlineCode: flight.airlineCode,
		connection: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(day.next), to => {
				const change = changeWords(flight, to)
				const target = `${titleOf(to)} to ${cityOf(to.to)}`
				return row('connection', change.label, target, clockIn(departureOf(to), to.from.timeZone), {
					glyph: 'clock',
					problem: Boolean.match(change.tight, {
						onFalse: Function.constUndefined,
						onTrue: () => ({reason: line([Option.some(target), change.was]), status: 'warning' as const})
					}),
					target: to.id
				})
			})
		),
		facts: pipe(
			facts,
			Array.some(fact => Option.isSome(fact.value)),
			Boolean.match({
				onFalse: Array.empty<{label: string; value: string}>,
				onTrue: () =>
					Array.map(facts, fact => ({label: fact.label, value: Option.getOrElse(fact.value, Function.constant('—'))}))
			})
		),
		from: {
			city: cityOf(flight.from),
			code: codeOf(flight.from),
			moved: movedOf(times.was, Option.getOrUndefined(times.value)),
			time: Option.getOrElse(times.value, Function.constant(''))
		},
		hero: day.hero,
		line: `${dateOf(flight)} · ${spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))}`,
		note: Option.getOrUndefined(
			pipe(
				drive,
				Option.filter(() => day.toAirport),
				Option.map(minutes => `${flight.from.name} in ${travelLabel(Duration.toMinutes(minutes))} by car`)
			)
		),
		status: statusOf(flight, now),
		steps: [
			row('boards', 'Boarding', '', clockIn(boardsAt(flight), flight.from.timeZone), {
				glyph: 'ticket',
				moved: movedOf(boarded, clockIn(boardsAt(flight), flight.from.timeZone))
			}),
			row(
				'departs',
				'Departs',
				line([Option.some(flight.from.name), Option.flatMap(flight.live, live => live.aircraft)]),
				Option.getOrUndefined(times.value),
				{glyph: 'airplane.departure', moved: movedOf(times.was, Option.getOrUndefined(times.value))}
			),
			row('lands', 'Lands', flight.to.name, arrivalClockOf(flight), {
				glyph: 'airplane.arrival',
				moved: movedOf(lands, arrivalClockOf(flight))
			}),
			...Array.getSomes([
				Option.liftPredicate(airportByRow(flight), () => day.toAirport),
				Option.map(problem, issue =>
					row('flight-problem', titleOf(flight), '', undefined, {glyph: 'exclamationmark.circle', problem: issue})
				),
				Option.map(late, minutes =>
					row('inbound', 'Inbound flight', '', undefined, {
						glyph: 'exclamationmark.circle',
						problem: {reason: `Plane flying in ${minutes} min late`, status: 'warning'}
					})
				)
			])
		],
		title: routeOf(flight),
		to: {
			city: cityOf(flight.to),
			code: codeOf(flight.to),
			moved: movedOf(lands, arrivalClockOf(flight)),
			time: arrivalClockOf(flight)
		},
		toAirport: day.toAirport,
		travellers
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

export function deleteAction<M>(flight: Flight, pending: boolean, press: (id: FlightId, name: string) => M) {
	return {
		action: {
			disabled: pending,
			id: 'more',
			label: 'More',
			menu: [{destructive: true, disabled: pending, id: 'delete', label: 'Delete'}],
			symbol: 'ellipsis'
		},
		messages: [{id: 'delete', onPress: press(flight.id, titleOf(flight))}]
	} satisfies ToolbarItem<M>
}
