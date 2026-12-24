import {Array, DateTime, Duration, Number, Option, pipe} from 'effect'

import type {Flight, FlightList, FlightPhase, Segment} from '#flights/contract.ts'
import {
	cancelledOf,
	departureOf,
	arrivalOf,
	knownAirborne,
	airborneReportExpired,
	reported,
	gateAt,
	arrived
} from '#flights/shared.ts'

// A day of flying: each flight leaves from where the one before it lands. One Live Activity follows it, handed from flight to flight at each landing.
export type Journey = Array.NonEmptyReadonlyArray<Flight>

export function divertedOf(flight: Flight) {
	return Option.exists(flight.live, live => live.state === 'diverted')
}

// The least time a change needs before it is tight: ten minutes between trains or buses, as a station change takes, and half an hour where a flight is involved.
const RIDE_CHANGE = Duration.minutes(10)
const FLIGHT_CHANGE = Duration.minutes(30)

// The change from `feeder` to `flight` as it stands now, and as booked. It is tight when the time left to make it, as it stands, is under what its mode needs, whether it was booked that short or shrank to it; a 26-minute change between trains is never tight.
export function changeOf(feeder: Flight, flight: Flight) {
	if (divertedOf(feeder)) return Option.none()
	const booked = DateTime.distance(feeder.arrives, flight.departs)
	const now = DateTime.distance(arrivalOf(feeder), departureOf(flight))
	return Option.some({
		booked,
		now,
		tight: Duration.isLessThan(now, feeder.mode === 'flight' || flight.mode === 'flight' ? FLIGHT_CHANGE : RIDE_CHANGE)
	})
}

// The whole minutes a flight leaves after its booked time, as every alert and screen counts them: 14 min 30 s late is 14.
export function delayOf(flight: Flight) {
	return Math.floor(Duration.toMinutes(DateTime.distance(flight.departs, departureOf(flight))))
}

// The whole minutes it lands after its booked time, counted as a departure's are.
export function landingDelayOf(flight: Flight) {
	return Math.floor(Duration.toMinutes(DateTime.distance(flight.arrives, arrivalOf(flight))))
}

// Boarding as the pass prints it, moved by the delay and never earlier; half an hour before departure without a pass. A train is boarded as it departs.
export function boardsAt(flight: Flight) {
	if (flight.mode !== 'flight') return departureOf(flight)
	return Option.match(flight.boardingAt, {
		onNone: () => DateTime.subtractDuration(departureOf(flight), Duration.minutes(30)),
		onSome: at => DateTime.addDuration(at, Duration.minutes(Number.max(0, delayOf(flight))))
	})
}

// The day's activity opens three hours before the first departure.
export function autoStartOf(journey: Journey) {
	return DateTime.subtractDuration(Array.headNonEmpty(journey).departs, Duration.hours(3))
}

// One step of the day: its flight, its phase, and the time the ring drains from `since` to `deadline`; the bar's current part fills over its own span.
export type Step = {
	deadline: Option.Option<DateTime.Utc>
	flight: Flight
	gate: ReturnType<typeof gateAt>
	index: number
	phase: FlightPhase
	segment: Segment
	segmentSince: DateTime.Utc
	segmentUntil: DateTime.Utc
	since: DateTime.Utc
}

type Span = {since: DateTime.Utc; until: DateTime.Utc}

type StepAt = {flight: Flight; index: number; phase: FlightPhase; segment: Segment}

function step(at: StepAt, since: DateTime.Utc, deadline: Option.Option<DateTime.Utc>, span: Option.Option<Span>) {
	return {
		...at,
		deadline,
		segmentSince: Option.match(span, {onNone: () => since, onSome: found => found.since}),
		segmentUntil: Option.match(span, {
			onNone: () => Option.getOrElse(deadline, () => since),
			onSome: found => found.until
		}),
		since
	} satisfies Omit<Step, 'gate'>
}

function takeoffOf(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(live => Option.orElse(live.takeoffActual, () => live.departureActual)),
		Option.getOrElse(() => departureOf(flight))
	)
}

// What every surface says of a ride still waiting after its departure time.
export const CHECK_DEPARTURE = 'Check departure'

// A report made since the departure still has it where it boards, so its platform stays and no clock may say it left.
export function stillBoarding(at: Step) {
	return (
		at.phase === 'boarding' &&
		Option.exists(at.flight.live, live => DateTime.isGreaterThanOrEqualTo(live.checkedAt, departureOf(at.flight)))
	)
}

export function currentLegIndexOf(flights: FlightList, now: DateTime.Utc) {
	return Array.findFirstIndex(
		flights,
		flight => !cancelledOf(flight) && !arrived(flight, now) && !airborneReportExpired(flight, now)
	)
}

// The first leg still to land, or the last once all have. An expired report yields to a current leg without counting as a landing.
export function legIndexOf(journey: Journey, now: DateTime.Utc) {
	const index = pipe(
		journey,
		Array.findFirstIndex(flight => cancelledOf(flight) || !arrived(flight, now)),
		Option.getOrElse(() => Number.decrement(journey.length))
	)
	if (!airborneReportExpired(journey[index] ?? Array.headNonEmpty(journey), now)) return index
	return Option.getOrElse(currentLegIndexOf(journey, now), () => index)
}

// Where the day stands at its flight; at a landing the day goes on to the next flight's gate.
export function stepOf(journey: Journey, now: DateTime.Utc) {
	const index = legIndexOf(journey, now)
	const flight = journey[index] ?? Array.headNonEmpty(journey)

	const gate = gateAt(flight, now)

	// A flight that will not fly, that flew or that is flying; none while it is still on the ground.
	const flying = {since: takeoffOf(flight), until: arrivalOf(flight)}
	if (cancelledOf(flight)) {
		return {
			gate,
			...step({flight, index, phase: 'cancelled', segment: 0}, flight.departs, Option.none(), Option.none())
		}
	}
	if (Option.exists(flight.live, live => live.state === 'diverted')) {
		return {
			gate,
			...step({flight, index, phase: 'diverted', segment: 3}, takeoffOf(flight), Option.none(), Option.some(flying))
		}
	}
	if (arrived(flight, now)) {
		return {
			gate,
			...step({flight, index, phase: 'landed', segment: 3}, arrivalOf(flight), Option.none(), Option.some(flying))
		}
	}
	if (
		// Off the ground: FlightAware saw it take off, or without its reports the clock passed the departure. Leaving the gate is not taking off.
		knownAirborne(flight) ||
		(Option.isNone(reported(flight, now)) && DateTime.isGreaterThanOrEqualTo(now, departureOf(flight)))
	) {
		return {
			gate,
			...step(
				{flight, index, phase: 'airborne', segment: 3},
				takeoffOf(flight),
				Option.liftPredicate(flying.until, at => DateTime.isLessThan(now, at)),
				Option.some(flying)
			)
		}
	}

	// Pushed back from the gate and not yet off the ground.
	if (Option.exists(reported(flight, now), live => live.state === 'departed')) {
		return {
			gate,
			...step(
				{flight, index, phase: 'taxiing', segment: 2},
				departureOf(flight),
				Option.none(),
				Option.some({since: boardsAt(flight), until: departureOf(flight)})
			)
		}
	}
	if (DateTime.isGreaterThanOrEqualTo(now, boardsAt(flight))) {
		return {
			gate,
			...step(
				{flight, index, phase: 'boarding', segment: 2},
				boardsAt(flight),
				Option.some(departureOf(flight)),
				Option.none()
			)
		}
	}
	return pipe(
		journey,
		Array.get(Number.decrement(index)),
		Option.match({
			onNone: () => {
				const first = Array.headNonEmpty(journey)
				return {
					gate,
					...step(
						{flight: first, index: 0, phase: 'gate', segment: 1},
						autoStartOf(journey),
						Option.some(boardsAt(first)),
						Option.none()
					)
				}
			},
			onSome: feeder => ({
				gate,
				...step(
					{flight, index, phase: 'gate', segment: 1},
					arrivalOf(feeder),
					Option.some(boardsAt(flight)),
					Option.none()
				)
			})
		})
	)
}
