import {Array, DateTime, Duration, Number, Option, pipe} from 'effect'

import type {Tone} from '@deslop/components/tokens'

import type {Ride, RideList, RidePhase} from '#rides/contract.ts'
import {cancelledOf, departureOf, arrivalOf, knownAirborne, reported, gateAt, arrived} from '#rides/shared.ts'

// A day's rides: each leaves from where the one before it lands. One Live Activity follows it, handed from ride to ride at each landing.
export type Journey = Array.NonEmptyReadonlyArray<Ride>

export function divertedOf(ride: Ride) {
	return Option.exists(ride.live, live => live.state === 'diverted')
}

// A train that drops the stop says so before it leaves, and can be boarded until its operator saw it go.
export function stillBoardable(ride: Ride, now: DateTime.Utc) {
	return (
		divertedOf(ride) &&
		!cancelledOf(ride) &&
		Option.exists(ride.live, live => Option.isNone(live.departureActual)) &&
		DateTime.isLessThan(now, arrivalOf(ride))
	)
}

// Whether it can still take anyone where it goes, or was.
function runs(ride: Ride, now: DateTime.Utc) {
	return stillBoardable(ride, now) || !(cancelledOf(ride) || divertedOf(ride))
}

// Whether a ride that will not run is no longer next: it would have arrived by now, or one that runs and leaves before that took its place, also once that one arrived. The ride before it never does: as booked it ends first, however late it is.
export function gaveWay(ride: Ride, rides: RideList, now: DateTime.Utc) {
	if (runs(ride, now)) return false
	if (DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))) return true
	return Array.some(
		rides,
		other =>
			runs(other, now) &&
			DateTime.isGreaterThan(other.arrives, ride.departs) &&
			DateTime.isLessThan(departureOf(other), arrivalOf(ride))
	)
}

// The least time a change needs before it is tight: ten minutes between trains or buses, as a station change takes, and half an hour where a flight is involved.
const RIDE_CHANGE = Duration.minutes(10)
const FLIGHT_CHANGE = Duration.minutes(30)

// The change from `feeder` to `ride` as it stands now, and as booked. It is tight when the time left to make it, as it stands, is under what its mode needs, whether it was booked that short or shrank to it; a 26-minute change between trains is never tight.
export function changeOf(feeder: Ride, ride: Ride) {
	if (divertedOf(feeder)) return Option.none()
	const booked = DateTime.distance(feeder.arrives, ride.departs)
	const now = DateTime.distance(arrivalOf(feeder), departureOf(ride))
	return Option.some({
		booked,
		now,
		tight: Duration.isLessThan(now, feeder.mode === 'flight' || ride.mode === 'flight' ? FLIGHT_CHANGE : RIDE_CHANGE)
	})
}

// The whole minutes a ride leaves after its booked time, as every alert and screen counts them: 14 min 30 s late is 14.
export function delayOf(ride: Ride) {
	return Math.floor(Duration.toMinutes(DateTime.distance(ride.departs, departureOf(ride))))
}

// The whole minutes it lands after its booked time, counted as a departure's are.
export function landingDelayOf(ride: Ride) {
	return Math.floor(Duration.toMinutes(DateTime.distance(ride.arrives, arrivalOf(ride))))
}

// Boarding as the pass prints it, moved by the delay and never earlier; half an hour before departure without a pass. A train is boarded as it departs.
export function boardsAt(ride: Ride) {
	if (ride.mode !== 'flight') return departureOf(ride)
	return Option.match(ride.boardingAt, {
		onNone: () => DateTime.subtractDuration(departureOf(ride), Duration.minutes(30)),
		onSome: at => DateTime.addDuration(at, Duration.minutes(Number.max(0, delayOf(ride))))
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
		Option.exists(at.ride.live, live => DateTime.isGreaterThanOrEqualTo(live.checkedAt, departureOf(at.ride)))
	)
}

// What every surface says of a ride still under way after its arrival time.
export const CHECK_ARRIVAL = 'Check arrival'
// A ride still under way past its arrival has not arrived yet, so no clock may say it did or count down to zero.
export function stillArriving(at: Step, now: DateTime.Utc) {
	return (at.phase === 'airborne' || at.phase === 'taxiing') && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(at.ride))
}

// The first leg still to land, or the last once all have. A diverted one is over at its arrival time, wherever it went.
export function legIndexOf(journey: Journey, now: DateTime.Utc) {
	return pipe(
		journey,
		Array.findFirstIndex(
			ride => !(arrived(ride, now) || (divertedOf(ride) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))))
		),
		Option.getOrElse(() => Number.decrement(journey.length))
	)
}

// One step of the day: the ride it is at, its gate and its phase.
export type Step = {gate: ReturnType<typeof gateAt>; index: number; phase: RidePhase; ride: Ride}

function phaseOf(ride: Ride, now: DateTime.Utc) {
	if (cancelledOf(ride)) return 'cancelled'
	if (divertedOf(ride)) return 'diverted'
	if (arrived(ride, now)) return 'landed'
	const report = reported(ride, now)
	if (Option.exists(report, live => live.state === 'departed')) return 'taxiing'
	// Off the ground: FlightAware saw it take off, or without a report made since departure the clock passed it. Leaving the gate is not taking off.
	if (
		knownAirborne(ride) ||
		(DateTime.isGreaterThanOrEqualTo(now, departureOf(ride)) &&
			!Option.exists(report, live => DateTime.isGreaterThanOrEqualTo(live.checkedAt, departureOf(ride))))
	) {
		return 'airborne'
	}
	return DateTime.isGreaterThanOrEqualTo(now, boardsAt(ride)) ? 'boarding' : 'gate'
}

// Where the day stands at its ride; at a landing the day goes on to the next ride's gate.
export function stepOf(journey: Journey, now: DateTime.Utc) {
	const index = legIndexOf(journey, now)
	const ride = journey[index] ?? Array.headNonEmpty(journey)
	return {gate: gateAt(ride, now), index, phase: phaseOf(ride, now), ride} satisfies Step
}

// How long before a train or a bus leaves it is time to go.
const GOING = Duration.minutes(15)

// From when it is time to go: a train or a bus a quarter of an hour before it leaves, a flight as it boards.
export function goAt(ride: Ride) {
	return ride.mode === 'flight' ? boardsAt(ride) : DateTime.subtractDuration(departureOf(ride), GOING)
}

// The colour of the time left: green while there is time and once on board, amber from when it is time to go or when an arrival is overdue on screen, red for a ride that leaves late or will not run.
export function paceOf(ride: Ride, now: DateTime.Utc) {
	const at = stepOf([ride], now)
	if (at.phase === 'cancelled' || at.phase === 'diverted') return 'error' satisfies Tone
	if (stillArriving(at, now)) return 'warning' satisfies Tone
	if (at.phase !== 'gate' && at.phase !== 'boarding') return 'healthy' satisfies Tone
	// The clock says it left, unless a report since then still has it where it boards.
	if (DateTime.isGreaterThanOrEqualTo(now, departureOf(ride)) && !stillBoarding(at)) return 'healthy' satisfies Tone
	if (delayOf(ride) >= 1) return 'error' satisfies Tone
	return DateTime.isGreaterThanOrEqualTo(now, goAt(ride)) ? 'warning' : 'healthy'
}
