import type {Record} from 'effect'
import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Function,
	HashSet,
	MutableHashSet,
	MutableList,
	HashMap,
	Number,
	Option,
	Order,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {flightWords} from '#activities/shared.ts'
import type {Flight, FlightId, FlightList, Place, PlaceCode, TravelTime} from '#flights/contract.ts'
import {
	afterArrival,
	airborneReportExpired,
	arrivalClockOf,
	arrivalOf,
	boardsAt,
	byDeparture,
	cancelledOf,
	changeOf,
	cityOf,
	currentLegIndexOf,
	departureOf,
	divertedOf,
	gateAt,
	HOUR,
	labelled,
	legIndexOf,
	line,
	localDate,
	spanLabel,
	stepOf,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import type {Journey, Step} from '#flights/shared.ts'

const HERO_PROBLEMS = {error: 'bad', warning: 'warn'} satisfies Record.ReadonlyRecord<ProblemStatus, RowProblem>

const SHORT_MONTH = new Intl.DateTimeFormat('en-GB', {month: 'short', timeZone: 'UTC'})

export type RowProblem = typeof RowProblem.Type
const RowProblem = Schema.Literals(['bad', 'warn'])
export type ProblemStatus = typeof ProblemStatus.Type
const ProblemStatus = Schema.Literals(['error', 'warning'])
export type ListProblem = {reason: string; status: ProblemStatus}

// "in 25 min", "in 1h 15m", or "in 3 days" from a day out.
export function inSpan(span: Duration.Duration) {
	const hours = Duration.toHours(span)
	if (hours >= 24) {
		const days = Number.round(hours / 24, 0)
		if (days === 1) return 'in a day'
		return `in ${days} days`
	}
	return `in ${spanLabel(span)}`
}

const CONNECTION_LIMIT = Duration.hours(12)
const BY_EVENT = Order.combineAll<AirportEvent>([
	Order.mapInput(DateTime.Order, event => event.at),
	Order.mapInput(Order.Boolean, event => event.landing),
	Order.mapInput(String.Order, event => event.flight.id)
])

type Arrival = {flight: Flight; before: Option.Option<Arrival>}
type AirportEvent = {at: DateTime.Utc; flight: Flight; landing: boolean}
type Connection = {feeder: Flight; onward: Flight}

const BY_FLIGHT = Order.combine(
	byDeparture,
	Order.mapInput(String.Order, (flight: Flight) => flight.id)
)

// At each booked departure, the airport's latest prior, unclaimed arrival is its feeder.
function connections(flights: FlightList) {
	return pipe(
		flights,
		Array.flatMap(flight => {
			const takesOff = {at: flight.departs, flight, landing: false} satisfies AirportEvent
			if (cancelledOf(flight) || !DateTime.isLessThan(flight.departs, flight.arrives)) return [takesOff]
			return [takesOff, {at: flight.arrives, flight, landing: true} satisfies AirportEvent]
		}),
		Array.sort(BY_EVENT),
		Array.mapAccum(HashMap.empty<PlaceCode, Arrival>(), (waiting, event) => {
			if (event.landing) {
				return [
					Option.match(event.flight.to.code, {
						onNone: () => waiting,
						onSome: airport =>
							HashMap.set(waiting, airport, {before: HashMap.get(waiting, airport), flight: event.flight})
					}),
					Option.none<Connection>()
				] as const
			}
			return Option.match(event.flight.from.code, {
				onNone: () => [waiting, Option.none<Connection>()] as const,
				onSome: airport =>
					pipe(
						waiting,
						HashMap.get(airport),
						Option.filter(last =>
							pipe(last.flight.arrives, DateTime.distance(event.at), Duration.isLessThanOrEqualTo(CONNECTION_LIMIT))
						),
						Option.match({
							onNone: () => [waiting, Option.none<Connection>()] as const,
							onSome: last =>
								[
									Option.match(last.before, {
										onNone: () => HashMap.remove(waiting, airport),
										onSome: earlier => HashMap.set(waiting, airport, earlier)
									}),
									Option.some({feeder: last.flight, onward: event.flight})
								] as const
						})
					)
			})
		}),
		sweep => Array.getSomes(sweep[1])
	)
}

function indexFlights(flights: FlightList) {
	const links = connections(flights)
	const feeders = pipe(
		links,
		Array.map(link => [link.onward.id, link.feeder] as const),
		HashMap.fromIterable
	)
	const onward = pipe(
		links,
		Array.map(link => [link.feeder.id, link.onward] as const),
		HashMap.fromIterable
	)
	const ordered = Array.sort(flights, BY_FLIGHT)
	const journeys = pipe(
		ordered,
		Array.filter(flight => !HashMap.has(feeders, flight.id)),
		Array.map(
			flight =>
				Array.prepend(
					Array.unfold(HashMap.get(onward, flight.id), next =>
						Option.map(next, leg => [leg, HashMap.get(onward, leg.id)] as const)
					),
					flight
				) satisfies Journey
		)
	)
	return {
		byId: pipe(
			flights,
			Array.map(flight => [flight.id, flight] as const),
			HashMap.fromIterable
		),
		feeders,
		journeys,
		members: pipe(
			journeys,
			Array.flatMap(journey => Array.map(journey, leg => [leg.id, journey] as const)),
			HashMap.fromIterable
		),
		ordered
	}
}

const indexes = new WeakMap<FlightList, ReturnType<typeof indexFlights>>()

export function flightIndex(flights: FlightList) {
	const cached = indexes.get(flights)
	if (cached !== undefined) return cached
	const indexed = indexFlights(flights)
	indexes.set(flights, indexed)
	return indexed
}

export function feederOf(flight: Flight, flights: FlightList) {
	return HashMap.get(flightIndex(flights).feeders, flight.id)
}

export function journeyOf(flights: FlightList, flight: Flight) {
	return HashMap.get(flightIndex(flights).members, flight.id)
}

// Flights not yet an hour past their landing, soonest first.
function upcomingOf(flights: FlightList, now: DateTime.Utc) {
	return Array.filter(flightIndex(flights).ordered, flight => !afterArrival(flight, now, HOUR))
}

// Flights that landed in the last thirty days, latest first.
export function pastOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flightIndex(flights).ordered,
		Array.filter(
			flight =>
				afterArrival(flight, now, HOUR) &&
				DateTime.isGreaterThan(arrivalOf(flight), DateTime.subtractDuration(now, Duration.days(30)))
		),
		Array.reverse
	)
}

// "Monday 23 November", the date the flight leaves on where it leaves.
export function dateOf(flight: Flight) {
	return DateTime.format(departureOf(flight), {
		day: 'numeric',
		locale: 'en-GB',
		month: 'long',
		timeZone: flight.from.timeZone,
		weekday: 'long'
	})
}

// Where a place counts as the same: its code, else its name.
function placeOf(place: Place) {
	return Option.getOrElse(place.code, () => place.name)
}

// The coming flights split into trips: each runs until the flight that lands where its first one left from, or until two weeks pass before the next one leaves.
function tripsIn(days: readonly Journey[]) {
	const trips = MutableList.make<MutableList.MutableList<Flight>>()
	Array.reduce(
		days,
		Option.none<{home: string; last: Flight; trip: MutableList.MutableList<Flight>}>(),
		(previous, day) => {
			const first = Array.headNonEmpty(day)
			const current = pipe(
				previous,
				Option.filter(
					found =>
						placeOf(found.last.to) !== found.home &&
						Duration.toDays(DateTime.distance(arrivalOf(found.last), departureOf(first))) < 14
				),
				Option.getOrElse(() => {
					const trip = MutableList.make<Flight>()
					MutableList.append(trips, trip)
					return {home: placeOf(first.from), last: first, trip}
				})
			)
			MutableList.appendAll(current.trip, day)
			return Option.some({...current, last: Array.lastNonEmpty(day)})
		}
	)
	return pipe(MutableList.toArray(trips), Array.map(MutableList.toArray), Array.filter(Array.isArrayNonEmpty))
}

// A trip is named for where it ends, or for where the stay is longest when it comes back home.
function nameOf(trip: Array.NonEmptyReadonlyArray<Flight>) {
	const last = Array.lastNonEmpty(trip)
	if (placeOf(last.to) !== placeOf(Array.headNonEmpty(trip).from)) return cityOf(last.to)
	return pipe(
		trip,
		Array.filterMap((flight, index) =>
			pipe(
				trip,
				Array.get(index + 1),
				Option.match({
					onNone: () => Result.failVoid,
					onSome: next =>
						Result.succeed({place: flight.to, stay: DateTime.distance(arrivalOf(flight), departureOf(next))})
				})
			)
		),
		Array.sort(Order.mapInput(Duration.Order, (found: {stay: Duration.Duration}) => found.stay)),
		Array.last,
		Option.match({onNone: () => cityOf(last.to), onSome: found => cityOf(found.place)})
	)
}

function monthOf(at: DateTime.Utc) {
	return DateTime.formatIntl(at, SHORT_MONTH)
}

function dayOf(at: DateTime.Utc) {
	return `${DateTime.toParts(at).day}`
}

// "4–16 Dec", "28 Nov – 3 Dec" or "4 Dec": the local dates of the first departure and the last landing.
function rangeOf(trip: Array.NonEmptyReadonlyArray<Flight>) {
	const first = Array.headNonEmpty(trip)
	const last = Array.lastNonEmpty(trip)
	const start = localDate(departureOf(first), first.from.timeZone)
	const end = localDate(arrivalOf(last), last.to.timeZone)
	if (DateTime.toEpochMillis(start) === DateTime.toEpochMillis(end)) return `${dayOf(start)} ${monthOf(start)}`
	if (DateTime.toParts(start).year === DateTime.toParts(end).year && monthOf(start) === monthOf(end)) {
		return `${dayOf(start)}–${dayOf(end)} ${monthOf(end)}`
	}
	return `${dayOf(start)} ${monthOf(start)} – ${dayOf(end)} ${monthOf(end)}`
}

// The coming flights as trips, soonest first, each with the name and dates it is told by; a connection follows the change to it, found among every flight saved so it keeps its row across a date and after the flight before it left the list.
export function tripsOf(flights: FlightList, now: DateTime.Utc) {
	const seen = MutableHashSet.empty<FlightId>()
	const days = Array.filterMap(upcomingOf(flights, now), flight =>
		pipe(
			journeyOf(flights, flight),
			Option.filter(day => !MutableHashSet.has(seen, Array.headNonEmpty(day).id)),
			Option.map(day => {
				MutableHashSet.add(seen, Array.headNonEmpty(day).id)
				return Array.filter(day, leg => !afterArrival(leg, now, HOUR))
			}),
			Option.filter(Array.isArrayNonEmpty),
			Option.match({onNone: () => Result.failVoid, onSome: Result.succeed})
		)
	)
	return Array.map(tripsIn(days), trip => ({
		name: `${nameOf(trip)} · ${rangeOf(trip)}`,
		rows: Array.map(trip, flight => ({feeder: feederOf(flight, flights), flight}))
	}))
}

// The next current flight's whole day, so a connection still has the flight before it.
function nextJourney(flights: FlightList, now: DateTime.Utc) {
	const coming = upcomingOf(flights, now)
	const first = coming[0]
	if (first === undefined) return Option.none<Journey>()
	const journey = journeyOf(flights, first)
	function expired(flight: Flight) {
		return airborneReportExpired(flight, now)
	}
	if (!expired(first) && !Option.exists(journey, day => expired(day[legIndexOf(day, now)] ?? first))) return journey
	return journeyOf(flights, coming[Option.getOrElse(currentLegIndexOf(coming, now), Function.constant(0))] ?? first)
}

// The flight under way or next, the one the board shows: the flight its day is at, so a landing hands the board to the connection.
export function boardOf(flights: FlightList, now: DateTime.Utc) {
	return Option.flatMap(nextJourney(flights, now), journey => Array.get(journey, legIndexOf(journey, now)))
}

// The flight a link opens: that one, or for the Live Activity's day link the flight the day is at.
export function openedFlight(flights: FlightList, target: {day: boolean; id: FlightId}, now: DateTime.Utc) {
	if (!target.day) return target.id
	return pipe(
		HashMap.get(flightIndex(flights).byId, target.id),
		Option.flatMap(flight => journeyOf(flights, flight)),
		Option.flatMap(journey => Array.get(journey, legIndexOf(journey, now))),
		Option.match({onNone: () => target.id, onSome: flight => flight.id})
	)
}

// The change from one flight to the next in words: "1h 15m to change", tight with what it was booked as.
export function changeWords(feeder: Flight, flight: Flight) {
	return Option.match(changeOf(feeder, flight), {
		onNone: () => ({label: 'Connection at risk', tight: true, was: Option.some('Inbound flight diverted')}),
		onSome: change => ({
			label: `${spanLabel(change.now)} to change`,
			tight: change.tight,
			was: Option.liftPredicate(`was ${spanLabel(change.booked)}`, () => change.tight)
		})
	})
}

// What the step's time large is counted to, in words: "in 25 min", "boards in 45 min", "at 15:02".
function timeLeft(props: ReturnType<typeof flightWords>, now: DateTime.Utc) {
	return Option.match(props.deadline, {
		onNone: () => String.trim(`${String.toLowerCase(props.until)} ${props.untilValue}`),
		onSome: at => {
			const left = inSpan(DateTime.distance(now, at))
			if (props.phase === 'gate') return `boards ${left}`
			if (props.phase === 'boarding') return `departs ${left}`
			return left
		}
	})
}

// The next step large, as the Live Activity words it: "Airport by", "09:30", "in 50 min".
export function heroOf(journey: Journey, current: Step, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const props = flightWords(journey, current, travel)
	return {
		label: props.label,
		pending: props.pending,
		problem: Option.liftPredicate<RowProblem>('bad', () => props.phase === 'cancelled' || props.phase === 'diverted'),
		right: timeLeft(props, now),
		value: props.value,
		was: props.was
	} satisfies Hero
}

// A step said large: its label, its value with what it was struck through, and how long is left.
export type Hero = {
	label: string
	pending: boolean
	problem: Option.Option<RowProblem>
	right: string
	value: string
	was: Option.Option<string>
}

// The change to a connection still ahead, said large: "To change in London", "1h 15m", "was 2h 05m".
export function changeHero(feeder: Flight, flight: Flight) {
	return Option.match(changeOf(feeder, flight), {
		onNone: () =>
			({
				label: 'Connection at risk',
				pending: false,
				problem: Option.some('warn'),
				right: 'Inbound flight diverted',
				value: 'Unknown',
				was: Option.none()
			}) satisfies Hero,
		onSome: change =>
			({
				label: `To change in ${cityOf(feeder.to)}`,
				pending: false,
				problem: Option.liftPredicate<RowProblem>('warn', () => change.tight),
				right: Boolean.match(change.tight, {
					onFalse: Function.constant(''),
					onTrue: () => `was ${spanLabel(change.booked)}`
				}),
				value: spanLabel(change.now),
				was: Option.none()
			}) satisfies Hero
	})
}

// The next step of the day the first coming flight belongs to, the whole day counted, so a connection never asks to leave for its airport.
export function nextHero(flights: FlightList, now: DateTime.Utc, travel: readonly TravelTime[]) {
	return Option.map(nextJourney(flights, now), journey => heroOf(journey, stepOf(journey, now, travel), now, travel))
}

// A time worth striking through: it moved five minutes or more from the one booked.
export function movedFrom(booked: DateTime.Utc, now: DateTime.Utc, timeZone: string) {
	return Option.liftPredicate(clockIn(booked, timeZone), () =>
		pipe(DateTime.distance(booked, now), Duration.abs, Duration.isGreaterThanOrEqualTo(Duration.minutes(5)))
	)
}

// The departure's time as it stands, with the booked time struck through once it moved.
export function departureTimes(flight: Flight) {
	return {
		value: Option.some(clockIn(departureOf(flight), flight.from.timeZone)),
		was: movedFrom(flight.departs, departureOf(flight), flight.from.timeZone)
	}
}

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating, said as its reason.
export function troubleOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return Option.some<ListProblem>({reason: 'Cancelled', status: 'error'})
	return Option.flatMap(flight.live, live => {
		if (live.state === 'diverted') return Option.some<ListProblem>({reason: 'Diverted', status: 'error'})
		return Option.liftPredicate<ListProblem>(
			{reason: `Updated ${clockIn(live.checkedAt, flight.from.timeZone)}`, status: 'warning'},
			() => gateAt(flight, now).stale
		)
	})
}

// The plane flying in, while it is the cause of a delay and boarding has not begun.
function inboundOf(flight: Flight, now: DateTime.Utc) {
	return pipe(
		flight.live,
		Option.flatMap(live => live.inboundDelay),
		Option.map(Duration.toMinutes),
		Option.filter(late => late >= 15 && DateTime.isLessThan(now, boardsAt(flight))),
		Option.map(late => ({reason: `Plane flying in ${late} min late`, status: 'warning'}) satisfies ListProblem)
	)
}

// A step of the day: what happens and when. At the gate its `gate` and `brief` lead above a laptop's fold.
type TripStep = {
	at: DateTime.Utc
	brief: Option.Option<string>
	gate: Option.Option<string>
	problem: Option.Option<ListProblem>
	time: string
	title: string
	was: Option.Option<string>
}

// A flight's boarding, departure and landing, with the change to the flight after it on its landing.
function stepsOfFlight(flight: Flight, next: Option.Option<Flight>, now: DateTime.Utc) {
	const terminal = labelled(
		'Terminal',
		Option.flatMap(flight.live, live => live.departureTerminal)
	)
	const gate = gateAt(flight, now).current
	const seat = labelled(
		'seat',
		travellersLine(flight, traveller => traveller.seat)
	)
	const group = labelled(
		'group',
		travellersLine(flight, traveller => traveller.boardingGroup)
	)
	const change = Option.map(next, found => ({
		...changeWords(flight, found),
		terminal: labelled(
			'Terminal',
			Option.flatMap(found.live, live => live.departureTerminal)
		)
	}))
	return [
		{
			at: boardsAt(flight),
			brief: pipe(line([terminal, seat, group]), String.capitalize, Option.liftPredicate(String.isNonEmpty)),
			gate,
			problem: Option.none<ListProblem>(),
			time: clockIn(boardsAt(flight), flight.from.timeZone),
			title: `${titleOf(flight)} boards`,
			was: Option.flatMap(flight.boardingAt, booked => movedFrom(booked, boardsAt(flight), flight.from.timeZone))
		},
		{
			at: departureOf(flight),
			brief: Option.none<string>(),
			gate: Option.none<string>(),
			problem: Option.orElse(troubleOf(flight, now), () => inboundOf(flight, now)),
			time: clockIn(departureOf(flight), flight.from.timeZone),
			title: `${titleOf(flight)} departs ${cityOf(flight.from)}`,
			was: movedFrom(flight.departs, departureOf(flight), flight.from.timeZone)
		},
		{
			at: arrivalOf(flight),
			brief: Option.none<string>(),
			gate: Option.none<string>(),
			problem: Option.flatMap(change, found =>
				Option.liftPredicate<ListProblem>(
					{reason: line([found.terminal, Option.some(found.label), found.was]), status: 'warning'},
					() => found.tight
				)
			),
			time: arrivalClockOf(flight),
			title: `Lands in ${cityOf(flight.to)}`,
			was: movedFrom(flight.arrives, arrivalOf(flight), flight.to.timeZone)
		}
	] satisfies TripStep[]
}

// The steps of the day the first coming flight belongs to, boarding, departing and landing for each flight still ahead, in order.
function stepsOf(flights: FlightList, now: DateTime.Utc) {
	const coming = HashSet.fromIterable(Array.map(upcomingOf(flights, now), flight => flight.id))
	const journey = Option.getOrElse(nextJourney(flights, now), Array.empty<Flight>)
	return Array.flatMap(journey, (flight, index) =>
		pipe(
			coming,
			HashSet.has(flight.id),
			Boolean.match({
				onFalse: Array.empty<TripStep>,
				onTrue: () => stepsOfFlight(flight, Array.get(journey, index + 1), now)
			})
		)
	)
}

// The next step said large with its small print under it.
export type NextBoard = {hero: Hero; line: Option.Option<string>}

// The next step above a laptop's fold in place of the change: its label large, its time with the gate for boarding, and its small print under it. Only a trip with a change to come has one.
export function nextBoardOf(flights: FlightList, now: DateTime.Utc) {
	const change = pipe(
		nextJourney(flights, now),
		Option.flatMap(journey => {
			const index = legIndexOf(journey, now)
			return Option.all({feeder: Array.get(journey, index), next: Array.get(journey, index + 1)})
		}),
		Option.getOrUndefined
	)
	if (change === undefined) return Option.none<NextBoard>()
	if (divertedOf(change.feeder)) {
		return Option.some({hero: changeHero(change.feeder, change.next), line: Option.none()})
	}
	const steps = stepsOf(flights, now)
	return pipe(
		Array.findFirst(steps, step => DateTime.isGreaterThanOrEqualTo(step.at, now)),
		Option.orElse(() => Array.last(steps)),
		Option.map(
			step =>
				({
					hero: {
						label: step.title,
						pending: false,
						problem: Option.map(step.problem, found => HERO_PROBLEMS[found.status]),
						right: pipe(
							step.at,
							Option.liftPredicate(at => DateTime.isGreaterThan(at, now)),
							Option.match({onNone: Function.constant(''), onSome: at => inSpan(DateTime.distance(now, at))})
						),
						value: Option.match(step.gate, {onNone: () => step.time, onSome: gate => `${gate} · ${step.time}`}),
						was: step.was
					},
					line: pipe(
						step.problem,
						Option.map(found => found.reason),
						Option.orElse(() => step.brief)
					)
				}) satisfies NextBoard
		)
	)
}
