import type {DateTime} from 'effect'
import {Array, Duration, Number, Option, Schema, Struct, pipe} from 'effect'

import {STATUS, clockIn, spanOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import {MODE_GLYPHS} from '#day/shared.ts'
import {boardsAt, changeOf, delayOf, landingDelayOf, stepOf, stillBoardable, stillBoarding} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Ride, RidePhase, Mode} from '#rides/contract.ts'
import {
	airborneReportExpired,
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	daysBetween,
	destinationOf,
	departureOf,
	gateAt,
	lastKnownGate,
	mapsLink,
	moved,
	postOf,
	reported,
	titleOf
} from '#rides/shared.ts'

export type ProblemStatus = typeof ProblemStatus.Type
export const ProblemStatus = Schema.Literals(['error', 'warning'])

export type ListProblem = {reason: string; status: ProblemStatus}

// The change from one ride to the next in words: "1h 15m to change", tight with what it was booked as when it shrank.
export function changeWords(feeder: Ride, ride: Ride) {
	return Option.match(changeOf(feeder, ride), {
		onNone: () => ({label: 'Connection at risk', tight: true, was: Option.some(`Inbound ${feeder.mode} diverted`)}),
		onSome: change => ({
			label: Duration.isLessThanOrEqualTo(change.now, Duration.zero)
				? 'Connection at risk'
				: `${spanOf(change.now)} to change`,
			tight: change.tight,
			was: Option.liftPredicate(
				`was ${spanOf(change.booked)}`,
				() =>
					change.tight &&
					pipe(change.booked, Duration.subtract(change.now), Duration.isGreaterThanOrEqualTo(Duration.minutes(1)))
			)
		})
	})
}

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating before the leg arrived, said as its reason: "No update since 23:51".
export function troubleOf(ride: Ride, now: DateTime.Utc) {
	if (cancelledOf(ride)) return Option.some<ListProblem>({reason: STATUS.cancelled, status: 'error'})
	return Option.flatMap(ride.live, live => {
		if (live.state === 'diverted') return Option.some<ListProblem>({reason: 'Diverted', status: 'error'})
		return Option.liftPredicate<ListProblem>(
			{reason: `No update since ${clockIn(live.checkedAt, ride.from.timeZone)}`, status: 'warning'},
			() => gateAt(ride, now).stale && !arrived(ride, now)
		)
	})
}

// A move between two gates or platforms, such as "platform 4 → 7"; one that stays put names its post once, "platform 4".
export function postMove(label: string, from: string, to: string) {
	return from === to ? `${label} ${to}` : `${label} ${from} → ${to}`
}

// A leg's or a day's state in the system's colours, with its words.
export type LegState = {readonly state: State; readonly text: string}

// The phase words for a leg currently in motion or boarding.
function activePhaseWords(mode: Mode, phase: RidePhase) {
	if (mode === 'flight') {
		if (phase === 'boarding') return 'Boarding'
		if (phase === 'taxiing') return 'Taxiing'
		return 'In the air'
	}
	return 'On board'
}

function legStatus(mode: Mode, phase: RidePhase, options: {readonly stale: boolean}) {
	if (phase === 'cancelled') return {state: 'error', text: STATUS.cancelled} satisfies LegState
	if (phase === 'diverted') return {state: 'error', text: 'Diverted'} satisfies LegState
	if (phase === 'landed') return {state: 'inactive', text: ''} satisfies LegState
	if (options.stale || phase === 'gate') return {state: 'progress', text: ''} satisfies LegState
	return {state: 'progress', text: activePhaseWords(mode, phase)} satisfies LegState
}

export const ON_TIME = 'On time'

// How late a leg runs, in the words every surface uses: `12 min late`, or `On time` while its report says so.
export function lateWords(minutes: number) {
	return minutes >= 1 ? `${spanOf(Duration.minutes(minutes))} late` : ON_TIME
}

// The minutes a leg runs late while its report is fresh, on a live or a saved board alike: its departure until it leaves, then its arrival; nothing for a leg that will not run or whose report went quiet.
function lateOf(step: Step, now: DateTime.Utc) {
	if (step.phase === 'cancelled' || step.phase === 'diverted' || Option.isNone(reported(step.ride, now))) {
		return Option.none<number>()
	}
	// Past its departure with no new time, nobody knows how late it is, only that it is not on time.
	if (stillBoarding(step) && delayOf(step.ride) < 1) return Option.none<number>()
	return Option.some(
		step.phase === 'airborne' || step.phase === 'taxiing' || step.phase === 'landed'
			? landingDelayOf(step.ride)
			: delayOf(step.ride)
	)
}

export type UpdateOptions = {readonly current?: boolean}

// What a change between two legs asks of the traveller: enough time, a tight one, or one that no longer works.
export type ChangeState = typeof ChangeState.Type
export const ChangeState = Schema.Literals(['broken', 'fine', 'tight'])

export type Change = {readonly number: string; readonly state: ChangeState; readonly text: string}

function changeTo(ride: Ride, next: Ride) {
	const number = titleOf(next)
	if (cancelledOf(next)) {
		return {number, state: 'broken', text: 'Connection cancelled'} satisfies Change
	}
	const words = changeWords(ride, next)
	if (!Option.exists(changeOf(ride, next), change => Duration.isPositive(change.now))) {
		return {number, state: 'broken', text: words.label} satisfies Change
	}
	return {number, state: words.tight ? 'tight' : 'fine', text: words.label} satisfies Change
}

export function legOf(day: Journey, index: number, now: DateTime.Utc, options: UpdateOptions) {
	const ride = day[index] ?? Array.headNonEmpty(day)
	const current = options.current !== false
	const step = stepOf([ride], now)
	const state = legStatus(ride.mode, step.phase, {stale: step.gate.stale || !current})
	const cancelled = step.phase === 'cancelled'
	const going = state.state === 'progress'
	const boards = going || stillBoardable(ride, now)
	const number = titleOf(ride)
	// Only a fresh report names the platform to walk to, a bus's printed bay aside. A quiet one, or a saved board, tells what was last seen and when, never as the platform now.
	const gate = pipe(
		ride.mode === 'bus' || current ? step.gate.current : Option.none<string>(),
		Option.filter(() => boards),
		Option.map(value => {
			const previous = pipe(
				ride.live,
				Option.flatMap(Struct.get('previousGate')),
				Option.filter(old => old !== value)
			)
			return {changed: Option.isSome(previous), label: postOf(ride), previous, value}
		})
	)
	const seen = pipe(
		lastKnownGate(ride, now, {current}),
		Option.filter(() => boards && Option.isNone(gate)),
		Option.map(last => ({at: last.checked, label: postOf(ride), value: last.value}))
	)
	const late = lateOf(step, now)
	const overdue = Option.filter(
		step.gate.checkedAt,
		() => going && step.gate.stale && !airborneReportExpired(ride, now)
	)

	const departs = clockIn(departureOf(ride), ride.from.timeZone)
	const lands = clockIn(arrivalOf(ride), ride.to.timeZone)

	// Beside its departure, an earlier clock says by itself that a night passes; any other change of day is told.
	const arrives =
		daysBetween(departureOf(ride), ride.from.timeZone, arrivalOf(ride), ride.to.timeZone) === 1 && lands < departs
			? lands
			: arrivalClockOf(ride)

	// The change to the next leg. A next leg that will not run breaks the journey as surely as a missed one, so it always speaks; after a leg that will not run itself there is no change to make.
	const onward = pipe(
		day,
		Array.get(Number.increment(index)),
		Option.filter(() => !cancelled),
		Option.map(next => changeTo(ride, next))
	)

	return {
		arrives,
		arrivesAt: arrivalOf(ride),
		// The booked arrival, struck beside the late one where it moved.
		arrivesWas: Option.liftPredicate(
			clockIn(ride.arrives, ride.to.timeZone),
			() => !cancelled && step.phase !== 'diverted' && moved(ride.arrives, arrivalOf(ride))
		),
		boarding: pipe(
			ride.boardingAt,
			Option.filter(() => step.phase === 'gate' && ride.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(ride), ride.from.timeZone))
		),
		// Under way or still to leave, even one that drops the stop.
		boards,
		coach: ride.reservation.coach,
		departs,
		departsAt: departureOf(ride),
		departsWas: Option.liftPredicate(
			clockIn(ride.departs, ride.from.timeZone),
			() => !cancelled && moved(ride.departs, departureOf(ride))
		),
		from: ride.from.name,
		fromMapUrl: mapsLink(ride.from),
		gate,
		id: ride.id,
		late,
		lateText: Option.map(late, lateWords),
		mode: ride.mode,
		number,
		onward,
		overdue,
		past: step.phase === 'landed',
		// Where it is boarded, as a train's platform or a flight's gate.
		post: postOf(ride),
		seat: ride.reservation.seat,
		// The platform last reported and when, once nobody can say it still holds.
		seen,
		state,
		// Its departure passed and it has not left.
		still: stillBoarding(step),
		symbol: MODE_GLYPHS[ride.mode],
		to: ride.to.name,
		toCity: destinationOf(ride),
		toMapUrl: mapsLink(ride.to),
		trackUrl: Option.liftPredicate('https://www.flixbus.it/track/', () => ride.mode === 'bus')
	}
}

export type Leg = ReturnType<typeof legOf>
