import {Array, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {Flight, TravelTime} from '#flights/contract.ts'
import {
	airportByOf,
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	departureOf,
	isBooked,
	labelled,
	leaveByOf,
	line,
	postOf,
	routeOf,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, spanLabel} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'

// Who flies and where they sit, by first name when known: "Matteo 14C · 14D".
function seatsLine(flight: Flight) {
	const seats = pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.map(traveller => Option.map(traveller.seat, seat => ({name: traveller.name, seat}))),
		Array.getSomes
	)
	if (Array.some(seats, found => Option.isSome(found.name))) {
		return pipe(
			seats,
			Array.map(found =>
				Option.match(found.name, {
					onNone: () => found.seat,
					onSome: name => `${Array.headNonEmpty(String.split(name, ' '))} ${found.seat}`
				})
			),
			Array.join(' · '),
			Option.some
		)
	}
	return pipe(
		seats,
		Array.map(found => found.seat),
		Array.dedupe,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty),
		value => labelled('Seats', value)
	)
}

const QUIET = {gate: Option.none(), noteWas: Option.none(), pending: false, untilValue: '', was: Option.none()}

function departsNote(flight: Flight) {
	const late = delayOf(flight) >= 5
	return {
		note: `Departs ${clockIn(departureOf(flight), flight.from.timeZone)}`,
		noteTone: late ? ('warn' as const) : ('plain' as const),
		noteWas: Option.liftPredicate(clockIn(flight.departs, flight.from.timeZone), () => late)
	}
}

// An old answer says when it was read, so it never reads as the current gate; on the way to the airport a delay leads, after it a tight change.
function problemOf(journey: Journey, current: Step) {
	if (current.phase === 'landed' || current.phase === 'cancelled' || current.phase === 'diverted') {
		return Option.none<string>()
	}
	// A delay of a quarter of an hour or more, with its cause when the plane flying in is as late.
	const delay = Option.liftPredicate(
		`${delayOf(current.flight)} min late`,
		() =>
			delayOf(current.flight) >= 15 &&
			Option.isSome(current.flight.live) &&
			(current.phase === 'leave' || current.phase === 'airport')
	)
	return pipe(
		current.gate.checkedAt,
		Option.filter(() => current.gate.stale),
		Option.map(checkedAt => `Updated ${clockIn(checkedAt, current.flight.from.timeZone)}`),
		Option.orElse(() => delay),
		Option.orElse(() =>
			pipe(
				// The change to the next flight while it is tight, in words: "1h 15m to change in London".
				Option.all({feeder: Array.get(journey, current.index), next: Array.get(journey, current.index + 1)}),
				Option.filter(found => !cancelledOf(found.next)),
				Option.flatMap(found =>
					pipe(
						changeOf(found.feeder, found.next),
						Option.filter(change => change.tight),
						Option.map(change => {
							if (Duration.isLessThanOrEqualTo(change.now, Duration.zero)) {
								return `${titleOf(found.next)} may leave before ${titleOf(found.feeder)} lands`
							}
							return `${spanLabel(change.now)} to change in ${cityOf(found.feeder.to)}`
						})
					)
				)
			)
		)
	)
}

function toneOf(current: Step, problem: Option.Option<string>) {
	if (current.phase === 'cancelled' || current.phase === 'diverted') return 'bad' as const
	return Option.isSome(problem) ? ('warn' as const) : ('plain' as const)
}

function leaveWords(current: Step, travel: readonly TravelTime[]) {
	const leave = current.phase === 'leave'
	const airportLabel = current.flight.mode === 'train' ? 'Station by' : 'Airport by'
	return {
		...departsNote(current.flight),
		label: leave ? 'Leave by' : airportLabel,
		small: `${titleOf(current.flight)} · ${routeOf(current.flight)}`,
		symbol: 'car.fill' as const,
		until: 'Time left',
		value: clockIn(
			pipe(
				leaveByOf(current.flight, travel),
				Option.filter(() => leave),
				Option.getOrElse(() => airportByOf(current.flight))
			),
			current.flight.from.timeZone
		)
	}
}

function gateWords(current: Step) {
	const connection = current.index > 0
	const seats = travellersLine(current.flight, traveller => traveller.seat)
	return {
		...departsNote(current.flight),
		gate: current.gate.current,
		label: connection ? `${postOf(current.flight)} for ${titleOf(current.flight)}` : postOf(current.flight),
		pending: Option.isNone(current.gate.current),
		small: line([Option.some(connection ? routeOf(current.flight) : titleOf(current.flight)), seats]),
		symbol: 'airplane.departure' as const,
		until: `${current.flight.mode === 'train' ? 'Departs' : 'Boards'} ${clockIn(boardsAt(current.flight), current.flight.from.timeZone)}`,
		value: Option.getOrElse(current.gate.current, Function.constant('Not yet')),
		was: current.gate.previous
	}
}

function boardingWords(current: Step) {
	return {
		gate: current.gate.current,
		label: Option.match(current.gate.current, {
			onNone: Function.constant('Boarding'),
			onSome: () => `Boarding at ${String.toLowerCase(postOf(current.flight))}`
		}),
		note: `Lands ${arrivalClockOf(current.flight)}`,
		noteTone: 'plain' as const,
		small: line([Option.some(titleOf(current.flight)), seatsLine(current.flight)]),
		symbol: 'airplane.departure' as const,
		until: `Departs ${clockIn(departureOf(current.flight), current.flight.from.timeZone)}`,
		value: Option.getOrElse(current.gate.current, Function.constant('Now')),
		was: current.gate.previous
	}
}

// Away from the gate, waiting to take off: when it left, and when it lands.
function taxiingWords(current: Step) {
	return {
		label: 'Left the gate at',
		note: '',
		noteTone: 'plain' as const,
		small: line([Option.some(titleOf(current.flight)), seatsLine(current.flight)]),
		symbol: 'airplane.departure' as const,
		until: 'Lands',
		untilValue: arrivalClockOf(current.flight),
		value: clockIn(departureOf(current.flight), current.flight.from.timeZone)
	}
}

function airborneWords(journey: Journey, current: Step) {
	const next = Array.get(journey, current.index + 1)
	const sameClock =
		DateTime.zonedOffset(
			DateTime.makeZonedUnsafe(arrivalOf(current.flight), {timeZone: current.flight.from.timeZone})
		) ===
		DateTime.zonedOffset(DateTime.makeZonedUnsafe(arrivalOf(current.flight), {timeZone: current.flight.to.timeZone}))
	return {
		label: `${current.flight.mode === 'train' ? 'Arrives' : 'Lands'} in ${cityOf(current.flight.to)}`,
		note: Option.match(next, {
			onNone: () => `Departed ${clockIn(departureOf(current.flight), current.flight.from.timeZone)}`,
			onSome: found => `${titleOf(found)} at ${clockIn(departureOf(found), found.from.timeZone)}`
		}),
		noteTone: 'plain' as const,
		small: sameClock
			? `${titleOf(current.flight)} · ${routeOf(current.flight)}`
			: `${titleOf(current.flight)} · ${cityOf(current.flight.to)} time`,
		symbol: 'airplane' as const,
		until: Option.match(current.deadline, {
			onNone: Function.constant('Estimate passed'),
			onSome: Function.constant('Time left')
		}),
		value: arrivalClockOf(current.flight)
	}
}

function landedWords(current: Step) {
	return {
		label: current.flight.mode === 'train' ? 'Arrived in' : 'Landed in',
		note: '',
		noteTone: 'plain' as const,
		small: `${titleOf(current.flight)} · ${routeOf(current.flight)}`,
		symbol: 'airplane.arrival' as const,
		until: 'At',
		untilValue: arrivalClockOf(current.flight),
		value: cityOf(current.flight.to)
	}
}

function endedWords(current: Step) {
	const cancelled = current.phase === 'cancelled'
	return {
		label: titleOf(current.flight),
		note: '',
		noteTone: 'plain' as const,
		small: routeOf(current.flight),
		symbol: 'exclamationmark.triangle.fill' as const,
		until: cancelled ? 'Was to depart' : 'Was to land',
		untilValue: cancelled
			? clockIn(current.flight.departs, current.flight.from.timeZone)
			: clockIn(current.flight.arrives, current.flight.to.timeZone),
		value: cancelled ? 'Cancelled' : 'Diverted'
	}
}

function phaseWords(journey: Journey, current: Step, travel: readonly TravelTime[]) {
	if (current.phase === 'leave' || current.phase === 'airport') return leaveWords(current, travel)
	if (current.phase === 'gate') return gateWords(current)
	if (current.phase === 'boarding') return boardingWords(current)
	if (current.phase === 'taxiing') return taxiingWords(current)
	if (current.phase === 'airborne') return airborneWords(journey, current)
	if (current.phase === 'landed') return landedWords(current)
	return endedWords(current)
}

// The same step is worded for the board and pass as for the Live Activity.
export function flightWords(journey: Journey, current: Step, travel: readonly TravelTime[]) {
	const problem = problemOf(journey, current)
	return {
		...QUIET,
		deadline: current.deadline,
		delay: Duration.minutes(delayOf(current.flight)),
		phase: current.phase,
		problem,
		segment: current.segment,
		segmentSince: current.segmentSince,
		segmentUntil: current.segmentUntil,
		since: current.since,
		tone: toneOf(current, problem),
		...phaseWords(journey, current, travel)
	}
}
