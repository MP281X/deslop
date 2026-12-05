import type {Record} from 'effect'
import {Array, Boolean, DateTime, Duration, Function, HashSet, Number, Option, Schema, String, pipe} from 'effect'

import type {Absent} from '@deslop/components/model'
import {clockIn} from '@deslop/runtime/shared/format'

import {flightWords} from '#activities/shared.ts'
import {upcomingOf, nextJourney} from '#connections/shared.ts'
import type {Flight, FlightList, TravelTime} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	departureOf,
	gateAt,
	labelled,
	line,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {boardsAt, changeOf, divertedOf, legIndexOf, spanLabel, stepOf} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'

const HERO_PROBLEMS = {error: 'bad', warning: 'warn'} satisfies Record.ReadonlyRecord<ProblemStatus, RowProblem>

export type RowProblem = typeof RowProblem.Type

const RowProblem = Schema.Literals(['bad', 'warn'])

export type ProblemStatus = typeof ProblemStatus.Type

const ProblemStatus = Schema.Literals(['error', 'warning'])

export type ListProblem = {reason: string; status: ProblemStatus}

// A plane flying in at least fifteen minutes late is worth calling out.
export function significantInboundDelay(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(live => live.inboundDelay),
		Option.map(Duration.toMinutes),
		Option.filter(minutes => minutes >= 15)
	)
}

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

// The next step large, as the Live Activity words it: "Airport by", "09:30", "in 50 min".
export function heroOf(journey: Journey, current: Step, now: DateTime.Utc, travel: readonly TravelTime[]) {
	const props = flightWords(journey, current, travel)
	return {
		label: props.label,
		pending: props.pending,
		problem: Option.liftPredicate<RowProblem>('bad', () => props.phase === 'cancelled' || props.phase === 'diverted'),
		right: Option.match(props.deadline, {
			onNone: () => String.trim(`${String.toLowerCase(props.until)} ${props.untilValue}`),
			onSome: at => {
				const left = inSpan(DateTime.distance(now, at))
				if (props.phase === 'gate') return `boards ${left}`
				if (props.phase === 'boarding') return `departs ${left}`
				return left
			}
		}),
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
	// The steps of the day the first coming flight belongs to, boarding, departing and landing for each flight still ahead, in order.
	const coming = HashSet.fromIterable(Array.map(upcomingOf(flights, now), flight => flight.id))
	const journey = Option.getOrElse(nextJourney(flights, now), Array.empty<Flight>)
	// A flight's boarding, departure and landing, with the change to the flight after it on its landing.
	const steps = Array.flatMap(journey, (flight, index) => {
		if (!HashSet.has(coming, flight.id)) return []
		const next = Array.get(journey, index + 1)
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
		const connection = Option.map(next, found => ({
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
				problem: Option.orElse(troubleOf(flight, now), () =>
					pipe(
						significantInboundDelay(flight),
						Option.filter(() => DateTime.isLessThan(now, boardsAt(flight))),
						Option.map(late => ({reason: `Plane flying in ${late} min late`, status: 'warning'}) satisfies ListProblem)
					)
				),
				time: clockIn(departureOf(flight), flight.from.timeZone),
				title: `${titleOf(flight)} departs ${cityOf(flight.from)}`,
				was: movedFrom(flight.departs, departureOf(flight), flight.from.timeZone)
			},
			{
				at: arrivalOf(flight),
				brief: Option.none<string>(),
				gate: Option.none<string>(),
				problem: Option.flatMap(connection, found =>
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
	})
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

export const COLUMN = {display: 'flex', flexDirection: 'column'} as const

export const START = {alignItems: 'flex-start', justifyContent: 'flex-start'} as const

export const END = {alignItems: 'flex-end', justifyContent: 'flex-end'} as const

export const ACROSS = {alignItems: 'center', display: 'flex', flexDirection: 'row'} as const

// What a value that may be absent draws, as one element or none.
export function present<A, B>(value: A | Absent, draw: (found: A) => B) {
	return Option.toArray(Option.map(Option.fromUndefinedOr(value), draw))
}

// The elements when the condition holds, none when it does not.
export function when<A>(condition: boolean, draw: () => A) {
	return Boolean.match(condition, {onFalse: Array.empty<A>, onTrue: () => [draw()]})
}
