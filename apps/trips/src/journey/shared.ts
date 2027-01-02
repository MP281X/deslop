import {Array, DateTime, Duration, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import type {Tone} from '@deslop/components/tokens'

import type {Ride, RidePhase} from '#rides/contract.ts'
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

// The least time a change needs before it is tight: ten minutes between trains or buses, as a station change takes, and half an hour where a flight is involved.
const RIDE_CHANGE = Duration.minutes(10)
const FLIGHT_CHANGE = Duration.minutes(30)
// A missed or diverted feeder breaks a direct onward connection (under three hours), never an evening return hours later.
const DIRECT_CHANGE = Duration.hours(3)

export type ChangeStatus = typeof ChangeStatus.Type
export const ChangeStatus = Schema.Literals(['ok', 'tight', 'missed', 'cancelled'])

// One change (wait / layover) between consecutive legs of a journey, computed from live times.
export type Change = {
	readonly booked: Duration.Duration
	readonly duration: Option.Option<Duration.Duration>
	readonly endsAt: DateTime.Utc
	readonly feeder: Ride
	readonly next: Ride
	readonly startsAt: DateTime.Utc
	readonly status: ChangeStatus
	readonly tight: boolean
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
// A fresh operator report made since the departure still has it where it boards, so its platform stays and no clock may say it left.
export function stillBoarding(at: Step) {
	return (
		at.phase === 'boarding' &&
		Option.exists(at.ride.live, live =>
			Option.exists(live.statusCheckedAt, checked => DateTime.isGreaterThanOrEqualTo(checked, departureOf(at.ride)))
		)
	)
}

// What every surface says of a ride still under way after its arrival time.
export const CHECK_ARRIVAL = 'Check arrival'
// A ride still under way past its arrival has not arrived yet, so no clock may say it did or count down to zero.
export function stillArriving(at: Step, now: DateTime.Utc) {
	return (at.phase === 'airborne' || at.phase === 'taxiing') && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(at.ride))
}

// What every surface says of a missed connection: never pretend the traveller boarded a train that left before they arrived.
export const CHECK_CONNECTION = 'Check connection'

// One step of the day: the ride it is at, its gate, its phase, its pace, and the changes immediately before and after it.
export type Step = {
	readonly gate: ReturnType<typeof gateAt>
	readonly incoming: Option.Option<Change>
	readonly index: number
	readonly missed: boolean
	readonly onward: Option.Option<Change>
	readonly pace: Tone
	readonly phase: RidePhase
	readonly ride: Ride
}

// How long before a train or a bus leaves it is time to go.
const GOING = Duration.minutes(15)

// From when it is time to go: a train or a bus a quarter of an hour before it leaves, a flight as it boards.
export function goAt(ride: Ride) {
	return ride.mode === 'flight' ? boardsAt(ride) : DateTime.subtractDuration(departureOf(ride), GOING)
}

function checkedSinceDeparture(report: Ride['live'], ride: Ride) {
	return Option.exists(report, live =>
		Option.exists(live.statusCheckedAt, checked => DateTime.isGreaterThanOrEqualTo(checked, departureOf(ride)))
	)
}

function paceFor(phase: RidePhase, ride: Ride, now: DateTime.Utc) {
	if (Array.contains(Tuple.make('cancelled', 'diverted', 'missed'), phase)) return 'error' satisfies Tone
	if (Array.contains(Tuple.make('airborne', 'taxiing'), phase)) {
		return DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))
			? ('warning' satisfies Tone)
			: ('healthy' satisfies Tone)
	}
	if (phase === 'landed') return 'healthy' satisfies Tone
	const pastDeparture = DateTime.isGreaterThanOrEqualTo(now, departureOf(ride))
	const heldAtGate = phase === 'boarding' && checkedSinceDeparture(ride.live, ride)
	if (pastDeparture && !heldAtGate) return 'healthy' satisfies Tone
	if (delayOf(ride) >= 1) return 'error' satisfies Tone
	return DateTime.isGreaterThanOrEqualTo(now, goAt(ride)) ? ('warning' satisfies Tone) : ('healthy' satisfies Tone)
}

function activePhase(ride: Ride, now: DateTime.Utc) {
	const report = reported(ride, now)
	if (Option.exists(report, live => live.state === 'departed')) return 'taxiing' satisfies RidePhase
	const clockLeft = DateTime.isGreaterThanOrEqualTo(now, departureOf(ride)) && !checkedSinceDeparture(report, ride)
	if (knownAirborne(ride) || clockLeft) return 'airborne' satisfies RidePhase
	return DateTime.isGreaterThanOrEqualTo(now, boardsAt(ride))
		? ('boarding' satisfies RidePhase)
		: ('gate' satisfies RidePhase)
}

function phaseOf(ride: Ride, now: DateTime.Utc, options: {readonly current: boolean; readonly missed: boolean}) {
	if (cancelledOf(ride)) return 'cancelled' satisfies RidePhase
	if (divertedOf(ride)) return 'diverted' satisfies RidePhase
	// A train that left while the inbound leg was still underway was missed; never infer boarding or arrival from its clock.
	if (options.missed) return 'missed' satisfies RidePhase
	// Offline with no fresh report, advance past arrival by the clock just as the widget and Live Activity do.
	const offlineArrived =
		!options.current && Option.isNone(reported(ride, now)) && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(ride))
	if (arrived(ride, now) || offlineArrived) return 'landed' satisfies RidePhase
	return activePhase(ride, now)
}

function statusOf(
	next: Ride,
	options: {
		readonly duration: Option.Option<Duration.Duration>
		readonly feederLost: boolean
		readonly missedByTime: boolean
		readonly threshold: Duration.Duration
	}
) {
	if (cancelledOf(next)) return 'cancelled' satisfies ChangeStatus
	if (options.feederLost || options.missedByTime) return 'missed' satisfies ChangeStatus
	if (Option.exists(options.duration, gap => Duration.isLessThan(gap, options.threshold))) {
		return 'tight' satisfies ChangeStatus
	}
	return 'ok' satisfies ChangeStatus
}

function changeBetween(feeder: Step, next: Ride, now: DateTime.Utc) {
	const booked = DateTime.distance(feeder.ride.arrives, next.departs)
	const startsAt = arrivalOf(feeder.ride)
	// A ride still on its way past its estimate gets in no sooner than now, so the wait shrinks by the minute. A report that lags is no proof the next ride was missed.
	const begins = Array.contains(Tuple.make('airborne', 'taxiing'), feeder.phase)
		? DateTime.max(startsAt, now)
		: startsAt
	const endsAt = departureOf(next)
	const threshold = feeder.ride.mode === 'flight' || next.mode === 'flight' ? FLIGHT_CHANGE : RIDE_CHANGE
	const feederLost = divertedOf(feeder.ride) || (feeder.missed && Duration.isLessThan(booked, DIRECT_CHANGE))
	const duration = feederLost ? Option.none<Duration.Duration>() : Option.some(DateTime.distance(begins, endsAt))
	const status = statusOf(next, {
		duration,
		feederLost,
		missedByTime:
			!(
				DateTime.isLessThanOrEqualTo(startsAt, now) &&
				Option.exists(
					reported(next, now),
					live =>
						!Array.contains(Tuple.make('airborne', 'departed', 'arrived', 'landed'), live.state) &&
						Option.exists(live.statusCheckedAt, checked => DateTime.isGreaterThanOrEqualTo(checked, endsAt))
				)
			) &&
			(DateTime.isGreaterThanOrEqualTo(startsAt, endsAt) ||
				Option.exists(
					feeder.ride.live,
					live =>
						Array.contains(Tuple.make('airborne', 'departed'), live.state) &&
						Option.exists(live.statusCheckedAt, checked => DateTime.isGreaterThan(checked, endsAt))
				)),
		threshold
	})
	return {
		booked,
		duration,
		endsAt,
		feeder: feeder.ride,
		next,
		startsAt,
		status,
		tight: status !== 'ok'
	} satisfies Change
}

// Whether `next` could not be boarded from `feeder` (direct connection broken by diversion/miss, or inbound arrived/confirmed moving past departure).
function missedFrom(change: Change) {
	if (cancelledOf(change.next) || divertedOf(change.next) || change.status !== 'missed') return false
	return Option.isSome(change.duration) || Duration.isLessThan(change.booked, DIRECT_CHANGE)
}

// The single ordered timeline of rides and waits for one journey at `now`.
export function timelineOf(journey: Journey, now: DateTime.Utc, options: {readonly current?: boolean} = {}) {
	const current = options.current !== false
	const [, raw] = Array.mapAccum(journey, Option.none<Step>(), (previous, ride, index) => {
		const incoming = Option.map(previous, feeder => changeBetween(feeder, ride, now))
		const phase = phaseOf(ride, now, {current, missed: Option.exists(incoming, missedFrom)})
		const step: Step = {
			gate: gateAt(ride, now),
			incoming,
			index,
			missed: phase === 'missed',
			onward: Option.none<Change>(),
			pace: paceFor(phase, ride, now),
			phase,
			ride
		}
		return Tuple.make(Option.some(step), step)
	})
	const steps = Array.map(raw, (step, index) => ({
		...step,
		onward: pipe(raw, Array.get(Number.increment(index)), Option.flatMap(Struct.get('incoming')))
	}))
	return {
		active: pipe(
			steps,
			Array.findFirst(
				step =>
					!(
						step.phase === 'landed' ||
						(Array.contains(Tuple.make('diverted', 'missed'), step.phase) &&
							DateTime.isGreaterThanOrEqualTo(now, arrivalOf(step.ride)))
					)
			),
			Option.getOrElse(() => Array.lastNonEmpty(steps))
		),
		journey,
		steps
	}
}

// Where the day stands at its ride; at a landing the day goes on to the next ride's gate.
export function stepOf(journey: Journey, now: DateTime.Utc) {
	return timelineOf(journey, now).active
}

// The colour of the time left: green while there is time and once on board, amber from when it is time to go or when an arrival is overdue on screen, red for a ride that leaves late or will not run.
export function paceOf(ride: Ride, now: DateTime.Utc) {
	return timelineOf([ride], now).active.pace
}
