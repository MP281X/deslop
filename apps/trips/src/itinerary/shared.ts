import type {DateTime} from 'effect'
import {Array, Duration, Number, Option, pipe} from 'effect'

import {STATUS, clockIn, spanOf} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'

import {MODE_GLYPHS} from '#day/shared.ts'
import {
	boardsAt,
	changeOf,
	delayOf,
	divertedOf,
	landingDelayOf,
	stepOf,
	stillArriving,
	stillBoardable,
	stillBoarding
} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Ride} from '#rides/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	daysBetween,
	destinationOf,
	departureOf,
	gateAt,
	mapsLink,
	postOf,
	reported,
	titleOf
} from '#rides/shared.ts'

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

// Why a leg will not run, or not all the way.
function failedOf(ride: Ride) {
	if (cancelledOf(ride)) return Option.some(STATUS.cancelled)
	return Option.liftPredicate('Diverted', () => divertedOf(ride))
}

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating before the leg arrived, said as its reason: "No update since 23:51".
export function troubleOf(ride: Ride, now: DateTime.Utc) {
	return Option.orElse(failedOf(ride), () =>
		pipe(
			ride.live,
			Option.filter(() => gateAt(ride, now).stale && !arrived(ride, now)),
			Option.map(live => `No update since ${clockIn(live.checkedAt, ride.from.timeZone)}`)
		)
	)
}

export const ON_TIME = 'On time'

// How late a leg runs, in the words every surface uses: `12 min late`, or `On time` while its report says so.
export function lateWords(minutes: number) {
	return minutes >= 1 ? `${spanOf(Duration.minutes(minutes))} late` : ON_TIME
}

// The minutes a leg runs late while its report is fresh, on a live or a saved board alike: its departure until it leaves, then its arrival; nothing for a leg that will not run or whose report went quiet.
function lateOf(step: Step, now: DateTime.Utc) {
	if (Array.contains(['cancelled', 'diverted'], step.phase) || Option.isNone(reported(step.ride, now))) {
		return Option.none<number>()
	}
	const minutes = Array.contains(['airborne', 'taxiing', 'landed'], step.phase)
		? landingDelayOf(step.ride)
		: delayOf(step.ride)
	// Past its departure or arrival with no new time, nobody knows how late it is, only that it is not on time.
	if (minutes < 1 && (stillBoarding(step) || stillArriving(step, now))) return Option.none<number>()
	return Option.some(minutes)
}

export type UpdateOptions = {readonly current?: boolean}

// The change to the next leg, in the colour of whether it still works: none with enough time.
function changeTo(ride: Ride, next: Ride) {
	if (cancelledOf(next)) return {text: 'Connection cancelled', tone: Option.some<Tone>('error')}
	const words = changeWords(ride, next)
	const works = Option.exists(changeOf(ride, next), change => Duration.isPositive(change.now))
	return {text: words.label, tone: Option.liftPredicate<Tone>(works ? 'warning' : 'error', () => words.tight)}
}

export function legOf(day: Journey, index: number, now: DateTime.Utc, options: UpdateOptions) {
	const ride = day[index] ?? Array.headNonEmpty(day)
	const current = options.current !== false
	const step = stepOf([ride], now)
	const cancelled = step.phase === 'cancelled'
	const failed = failedOf(ride)
	const going = step.phase !== 'landed' && Option.isNone(failed)
	const boards = going || stillBoardable(ride, now)
	const number = titleOf(ride)
	// Only a fresh report names the platform to walk to, a bus's printed bay aside. A quiet one, or a saved board, tells what was last seen and when, never as the platform now.
	const gate = pipe(
		ride.mode === 'bus' || current ? step.gate.current : Option.none<string>(),
		Option.filter(() => boards),
		Option.map(value => ({previous: step.gate.previous, value}))
	)
	const seen = pipe(
		Option.all({checkedAt: step.gate.checkedAt, value: step.gate.lastKnown}),
		Option.filter(() => boards && Option.isNone(gate)),
		Option.map(last => ({at: clockIn(last.checkedAt, ride.from.timeZone), value: last.value}))
	)
	const late = lateOf(step, now)
	const overdue = Option.filter(step.gate.checkedAt, () => going && step.gate.stale)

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
		// The booked arrival, struck beside a later one.
		arrivesWas: Option.liftPredicate(
			clockIn(ride.arrives, ride.to.timeZone),
			() => !cancelled && step.phase !== 'diverted' && landingDelayOf(ride) >= 1
		),
		// Its arrival passed and it is still under way.
		arriving: stillArriving(step, now),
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
		departsWas: Option.liftPredicate(clockIn(ride.departs, ride.from.timeZone), () => !cancelled && delayOf(ride) >= 1),
		failed,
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
		ride,
		seat: ride.reservation.seat,
		// The platform last reported and when, once nobody can say it still holds.
		seen,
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
