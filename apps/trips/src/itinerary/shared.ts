import type {Record} from 'effect'
import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {activityProps} from '#activities/shared.ts'
import type {Flight, FlightId, FlightList, Place, TravelTime} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	boardsAt,
	byDeparture,
	cancelledOf,
	changeOf,
	cityOf,
	departureOf,
	feederOf,
	HOUR,
	isStale,
	journeyOf,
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

// Flights not yet an hour past their landing, soonest first.
function upcomingOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flights,
		Array.filter(flight => pipe(arrivalOf(flight), DateTime.addDuration(HOUR), DateTime.isGreaterThanOrEqualTo(now))),
		Array.sort(byDeparture)
	)
}

// Flights that landed in the last thirty days, latest first.
export function pastOf(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		flights,
		Array.filter(
			flight =>
				pipe(arrivalOf(flight), DateTime.addDuration(HOUR), DateTime.isLessThan(now)) &&
				DateTime.isGreaterThan(arrivalOf(flight), DateTime.subtractDuration(now, Duration.days(30)))
		),
		Array.sort(byDeparture),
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
function tripsIn(flights: readonly Flight[]): Array.NonEmptyReadonlyArray<Flight>[] {
	return Array.match(flights, {
		onEmpty: () => [],
		onNonEmpty: all => {
			const home = placeOf(Array.headNonEmpty(all).from)
			const end = pipe(
				all,
				Array.findFirstIndex(
					(flight, index) =>
						placeOf(flight.to) === home ||
						pipe(
							all,
							Array.get(index + 1),
							Option.exists(next => Duration.toDays(DateTime.distance(arrivalOf(flight), departureOf(next))) >= 14)
						)
				),
				Option.getOrElse(() => all.length - 1)
			)
			const [trip, rest] = Array.splitAtNonEmpty(all, end + 1)
			return [trip, ...tripsIn(rest)]
		}
	})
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
	return DateTime.format(at, {locale: 'en-GB', month: 'short', timeZone: 'UTC'})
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
	return Array.map(tripsIn(upcomingOf(flights, now)), trip => ({
		name: `${nameOf(trip)} · ${rangeOf(trip)}`,
		rows: Array.map(trip, flight => ({feeder: feederOf(flight, flights), flight}))
	}))
}

// The day of the next flight not yet an hour past its landing, from every flight saved, so a connection still has the flight before it.
function nextJourney(flights: FlightList, now: DateTime.Utc) {
	return pipe(
		upcomingOf(flights, now),
		Array.head,
		Option.flatMap(flight => journeyOf(flights, flight))
	)
}

// The flight under way or next, the one the board shows: the flight its day is at, so a landing hands the board to the connection.
export function boardOf(flights: FlightList, now: DateTime.Utc) {
	return Option.flatMap(nextJourney(flights, now), journey => Array.get(journey, legIndexOf(journey, now)))
}

// The change from the board's flight to the next of its day, which a laptop's board stands for above the fold.
function boardChangeOf(flights: FlightList, now: DateTime.Utc) {
	return Option.flatMap(nextJourney(flights, now), journey => {
		const index = legIndexOf(journey, now)
		return Option.all({feeder: Array.get(journey, index), next: Array.get(journey, index + 1)})
	})
}

// The flight a link opens: that one, or for the Live Activity's day link the flight the day is at.
export function openedFlight(flights: FlightList, target: {day: boolean; id: FlightId}, now: DateTime.Utc) {
	if (!target.day) return target.id
	return pipe(
		flights,
		Array.findFirst(flight => flight.id === target.id),
		Option.flatMap(flight => journeyOf(flights, flight)),
		Option.flatMap(journey => Array.get(journey, legIndexOf(journey, now))),
		Option.match({onNone: () => target.id, onSome: flight => flight.id})
	)
}

// The change from one flight to the next in words: "1h 15m to change", tight with what it was booked as.
export function changeWords(feeder: Flight, flight: Flight) {
	const change = changeOf(feeder, flight)
	return {
		label: `${spanLabel(change.now)} to change`,
		tight: change.tight,
		was: Option.liftPredicate(`was ${spanLabel(change.booked)}`, () => change.tight)
	}
}

// What the step's time large is counted to, in words: "in 25 min", "boards in 45 min", "at 15:02".
function timeLeft(props: ReturnType<typeof activityProps>, now: DateTime.Utc) {
	return Option.match(props.deadline, {
		onNone: () => `${String.toLowerCase(props.until)} ${props.untilValue}`,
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
	const props = activityProps(journey, current, travel, isStale(current.flight, now))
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
	const change = changeWords(feeder, flight)
	return {
		label: `To change in ${cityOf(feeder.to)}`,
		pending: false,
		problem: Option.liftPredicate<RowProblem>('warn', () => change.tight),
		right: Option.getOrElse(change.was, Function.constant('')),
		value: spanLabel(changeOf(feeder, flight).now),
		was: Option.none()
	} satisfies Hero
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
			() => isStale(flight, now)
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
	const gate = Option.flatMap(flight.live, live => live.departureGate)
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
	if (Option.isNone(boardChangeOf(flights, now))) return Option.none<NextBoard>()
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
