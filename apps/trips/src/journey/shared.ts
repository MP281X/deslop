import {Array, DateTime, Duration, Number, Option, Schema, String, pipe} from 'effect'

import {TravelMinutes} from '#flights/contract.ts'
import type {Flight, FlightList, FlightPhase, Segment, TravelTime} from '#flights/contract.ts'
import {
	HOUR,
	cancelledOf,
	departureOf,
	airportByOf,
	leaveByOf,
	arrivalOf,
	knownAirborne,
	airborneReportExpired,
	reported,
	gateAt,
	arrived,
	cityOf,
	directionsTo,
	isBooked,
	travelOptions,
	travelTo
} from '#flights/shared.ts'

// A day of flying: each flight leaves from where the one before it lands. One Live Activity follows it, handed from flight to flight at each landing.
export type Journey = Array.NonEmptyReadonlyArray<Flight>

// "45 min", or "1h 15m" from an hour.
export function spanLabel(span: Duration.Duration) {
	const minutes = Number.max(0, Number.round(Duration.toMinutes(span), 0))
	if (minutes < 60) return `${minutes} min`
	return `${Math.floor(minutes / 60)}h ${String.padStart(`${Number.remainder(minutes, 60)}`, 2, '0')}m`
}

export function divertedOf(flight: Flight) {
	return Option.exists(flight.live, live => live.state === 'diverted')
}

// The change from `feeder` to `flight` as it stands now, and as booked; it is tight under an hour or once it shrank by fifteen minutes.
export function changeOf(feeder: Flight, flight: Flight) {
	if (divertedOf(feeder)) return Option.none()
	const booked = DateTime.distance(feeder.arrives, flight.departs)
	const now = DateTime.distance(arrivalOf(feeder), departureOf(flight))
	return Option.some({
		booked,
		now,
		tight:
			Duration.isLessThan(now, HOUR) ||
			Duration.isLessThanOrEqualTo(now, Duration.subtract(booked, Duration.minutes(15)))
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
	if (flight.mode === 'train') return departureOf(flight)
	return Option.match(flight.boardingAt, {
		onNone: () => DateTime.subtractDuration(departureOf(flight), Duration.minutes(30)),
		onSome: at => DateTime.addDuration(at, Duration.minutes(Number.max(0, delayOf(flight))))
	})
}

// The day's activity opens three hours before the first departure, or a quarter of an hour before leaving home when that is earlier.
export function autoStartOf(journey: Journey, travel: readonly TravelTime[]) {
	const first = Array.headNonEmpty(journey)
	const early = DateTime.subtractDuration(first.departs, Duration.hours(3))
	return pipe(
		leaveByOf(first, travel),
		Option.map(at => DateTime.min(early, DateTime.subtractDuration(at, Duration.minutes(15)))),
		Option.getOrElse(() => early)
	)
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
		Option.getOrElse(() => journey.length - 1)
	)
	if (!airborneReportExpired(journey[index] ?? Array.headNonEmpty(journey), now)) return index
	return Option.getOrElse(currentLegIndexOf(journey, now), () => index)
}

// Where the day stands at its flight; at a landing the day goes on to the next flight's gate.
export function stepOf(journey: Journey, now: DateTime.Utc, travel: readonly TravelTime[]) {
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
		Array.get(index - 1),
		Option.match({
			onNone: () => {
				// The first flight on the way to its airport: leave by, then airport by, then its gate.
				const first = Array.headNonEmpty(journey)
				const start = autoStartOf(journey, travel)
				const toAirport = {since: start, until: airportByOf(first)}
				const leave = leaveByOf(first, travel)
				if (Option.exists(leave, by => DateTime.isLessThan(now, by))) {
					return {
						gate,
						...step({flight: first, index: 0, phase: 'leave', segment: 0}, start, leave, Option.some(toAirport))
					}
				}
				if (DateTime.isLessThan(now, airportByOf(first))) {
					return {
						gate,
						...step(
							{flight: first, index: 0, phase: 'airport', segment: 0},
							Option.getOrElse(leave, () => start),
							Option.some(airportByOf(first)),
							Option.some(toAirport)
						)
					}
				}
				return {
					gate,
					...step(
						{flight: first, index: 0, phase: 'gate', segment: 1},
						airportByOf(first),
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

type TimeChoice = typeof TimeChoice.Type

// The iPhone's picker names its choice `selection`, the page's select `value`.
const TimeChoice = Schema.Struct({
	selection: Schema.OptionFromOptionalKey(Schema.FiniteFromString),
	value: Schema.OptionFromOptionalKey(Schema.FiniteFromString)
})

// The minutes a picker or select reports, when they are a time to an airport.
export function chosenMinutes(value: unknown) {
	return pipe(
		Schema.decodeUnknownOption(TimeChoice)(value),
		Option.flatMap(choice => Option.orElse(choice.selection, () => choice.value)),
		Option.flatMap(Schema.decodeUnknownOption(TravelMinutes))
	)
}

// How long the way to the airport or station takes, named as the sheet asks it ("Bergamo airport", "Milano Centrale"), the times to choose from and the links that lead there.
export function airportTime(flight: Flight, travel: readonly TravelTime[]) {
	return Option.map(flight.from.code, airport => {
		const saved = Option.map(travelTo(flight, travel), Duration.toMinutes)
		const train = flight.mode === 'train'
		return {
			airport,
			directions: Option.liftPredicate(directionsTo(flight.from), () => Array.some(flight.travellers, isBooked)),
			minutes: saved,
			options: travelOptions(saved),
			place: train ? flight.from.name : `${cityOf(flight.from)} airport`,
			train
		}
	})
}
