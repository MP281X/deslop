import {Array, DateTime, Duration, Number, Option, pipe} from 'effect'

import type {Flight, FlightList, FlightPhase} from '#flights/contract.ts'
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

// One step of the day: the flight it is at, its gate and its phase.
export type Step = {flight: Flight; gate: ReturnType<typeof gateAt>; index: number; phase: FlightPhase}

function phaseOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return 'cancelled'
	if (divertedOf(flight)) return 'diverted'
	if (arrived(flight, now)) return 'landed'
	const report = reported(flight, now)
	// Off the ground: FlightAware saw it take off, or without its reports the clock passed the departure. Leaving the gate is not taking off.
	if (knownAirborne(flight) || (Option.isNone(report) && DateTime.isGreaterThanOrEqualTo(now, departureOf(flight)))) {
		return 'airborne'
	}
	if (Option.exists(report, live => live.state === 'departed')) return 'taxiing'
	return DateTime.isGreaterThanOrEqualTo(now, boardsAt(flight)) ? 'boarding' : 'gate'
}

// Where the day stands at its flight; at a landing the day goes on to the next flight's gate.
export function stepOf(journey: Journey, now: DateTime.Utc) {
	const index = legIndexOf(journey, now)
	const flight = journey[index] ?? Array.headNonEmpty(journey)
	return {flight, gate: gateAt(flight, now), index, phase: phaseOf(flight, now)} satisfies Step
}
