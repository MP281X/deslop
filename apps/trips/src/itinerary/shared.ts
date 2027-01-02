import type {DateTime} from 'effect'
import {Array, Duration, Function, Number, Option, pipe} from 'effect'

import {STATUS, clockIn, spanOf} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'

import {MODE_GLYPHS} from '#day/shared.ts'
import {
	CHECK_CONNECTION,
	CHECK_DEPARTURE,
	boardsAt,
	delayOf,
	divertedOf,
	landingDelayOf,
	stillArriving,
	stillBoardable,
	stillBoarding,
	timelineOf
} from '#journey/shared.ts'
import type {Change, ChangeStatus, Journey, Step} from '#journey/shared.ts'
import type {Mode, Ride, RideId} from '#rides/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	daysBetween,
	destinationOf,
	departureOf,
	landed,
	mapsLink,
	postOf,
	reported,
	samePlace,
	titleOf
} from '#rides/shared.ts'

function shrankWas(change: Change) {
	if (divertedOf(change.feeder)) return Option.some(`Inbound ${change.feeder.mode} diverted`)
	return Option.flatMap(change.duration, gap =>
		Option.liftPredicate(
			`was ${spanOf(change.booked)}`,
			() =>
				change.tight &&
				pipe(
					change.booked,
					Duration.subtract(Duration.max(Duration.zero, gap)),
					Duration.isGreaterThanOrEqualTo(Duration.minutes(1))
				)
		)
	)
}

// Why a leg will not run, not all the way, or could not be boarded.
function failedFor(step: Step) {
	if (step.phase === 'cancelled' || cancelledOf(step.ride)) return Option.some(STATUS.cancelled)
	if (step.phase === 'diverted' || divertedOf(step.ride)) return Option.some('Diverted')
	if (step.phase === 'missed') return Option.some(CHECK_CONNECTION)
	return Option.none<string>()
}

// Only a problem marks a row: a cancellation, a diversion, a missed connection, or live status that stopped updating before the leg arrived, said as its reason: "No update since 23:51".
export function troubleOf(ride: Ride, now: DateTime.Utc, options: {readonly step?: Step} = {}) {
	const resolved = options.step ?? timelineOf([ride], now).active
	return Option.orElse(failedFor(resolved), () =>
		pipe(
			resolved.gate.statusCheckedAt,
			Option.filter(() => resolved.gate.statusStale && !arrived(ride, now)),
			Option.map(at => `No update since ${clockIn(at, ride.from.timeZone)}`)
		)
	)
}

export const ON_TIME = 'On time'

// How late a leg runs, in the words every surface uses: `12 min late`, or `On time` while its report says so.
export function lateWords(minutes: number) {
	return minutes >= 1 ? `${spanOf(Duration.minutes(minutes))} late` : ON_TIME
}

// The minutes a leg runs late while its operator report is fresh: its departure until it leaves, then its arrival; nothing for a leg that will not run, was missed, or whose report went quiet.
function lateOf(step: Step, now: DateTime.Utc) {
	if (
		Array.contains(['cancelled', 'diverted', 'missed'] as const, step.phase) ||
		Option.isNone(reported(step.ride, now))
	) {
		return Option.none<number>()
	}
	const minutes = Array.contains(['airborne', 'taxiing', 'landed'] as const, step.phase)
		? landingDelayOf(step.ride)
		: delayOf(step.ride)
	// Past its departure or arrival with no new time, nobody knows how late it is, only that it is not on time.
	if (minutes < 1 && (stillBoarding(step) || stillArriving(step, now))) return Option.none<number>()
	return Option.some(minutes)
}

export type UpdateOptions = {readonly current?: boolean}

export type GateInfo = {readonly previous: Option.Option<string>; readonly value: string}
// Where a ride gets in, with when that was said once nobody can say it still holds.
type AlightInfo = {readonly seenAt: Option.Option<string>; readonly value: string}
export type SeenGate = {readonly at: string; readonly value: string}

// One change (wait / layover) on the journey timeline, with station, live length, status and next platform once known.
type TimelineChange = {
	readonly active: boolean
	readonly booked: Duration.Duration
	readonly duration: Option.Option<Duration.Duration>
	readonly elsewhere: boolean
	readonly endsAt: DateTime.Utc
	// Where and when the ride before gets in.
	readonly feeder: {
		readonly alights: Option.Option<AlightInfo>
		readonly arrives: string
		readonly arrivesWas: Option.Option<string>
		readonly post: string
	}
	readonly fromId: RideId
	readonly id: string
	readonly kind: 'change'
	readonly next: {
		readonly departs: string
		readonly departsAt: DateTime.Utc
		readonly departsWas: Option.Option<string>
		readonly gate: Option.Option<GateInfo>
		readonly id: RideId
		readonly mode: Mode
		readonly number: string
		readonly post: string
		readonly seen: Option.Option<SeenGate>
	}
	readonly past: boolean
	readonly shortText: string
	readonly startsAt: DateTime.Utc
	readonly station: string
	readonly status: ChangeStatus
	readonly text: string
	readonly toId: RideId
	readonly toStation: string
	readonly tone: Option.Option<Tone>
	readonly was: Option.Option<string>
}

function postFacts(step: Step, now: DateTime.Utc, options: {readonly current: boolean}) {
	const failed = failedFor(step)
	const going = step.phase !== 'landed' && Option.isNone(failed)
	const boards = going || stillBoardable(step.ride, now)
	// Only a fresh platform report names the platform to walk to, a bus's printed bay aside. A quiet one, or a saved board, tells what was last seen and when, never as the platform now.
	const gate = pipe(
		step.ride.mode === 'bus' || options.current ? step.gate.current : Option.none<string>(),
		Option.filter(() => boards),
		Option.map(value => ({previous: step.gate.previous, value}))
	)
	return {
		boards,
		failed,
		gate,
		going,
		seen: pipe(
			Option.all({checkedAt: step.gate.checkedAt, value: step.gate.lastKnown}),
			Option.filter(() => boards && Option.isNone(gate)),
			Option.map(last => ({at: clockIn(last.checkedAt, step.ride.from.timeZone), value: last.value}))
		)
	}
}

// The platform a ride gets in at: its operator's word while that is fresh, and for good once it said the ride arrived.
function alightsAt(step: Step, now: DateTime.Utc, options: {readonly current: boolean}) {
	const holds = landed(step.ride) || (options.current && Option.isSome(reported(step.ride, now)))
	return pipe(
		step.ride.live,
		Option.filter(() => Option.isNone(failedFor(step))),
		Option.flatMap(live =>
			Option.map(live.arrivalGate, value => ({
				seenAt: Option.liftPredicate(
					clockIn(
						Option.getOrElse(live.statusCheckedAt, () => live.checkedAt),
						step.ride.to.timeZone
					),
					() => !holds
				),
				value
			}))
		)
	) satisfies Option.Option<AlightInfo>
}

// The booked arrival, struck beside a later one.
function arrivesWas(step: Step) {
	return Option.liftPredicate(
		clockIn(step.ride.arrives, step.ride.to.timeZone),
		() => step.phase !== 'cancelled' && step.phase !== 'diverted' && landingDelayOf(step.ride) >= 1
	)
}

function changeSummary(change: Change) {
	if (change.status === 'cancelled') {
		return {
			shortText: 'Connection cancelled',
			text: 'Connection cancelled',
			tone: Option.some<Tone>('error'),
			was: Option.none<string>()
		}
	}
	if (change.status === 'missed') {
		return {
			shortText: CHECK_CONNECTION,
			text: CHECK_CONNECTION,
			tone: Option.some<Tone>('error'),
			was: shrankWas(change)
		}
	}
	if (Option.exists(change.duration, gap => Duration.isLessThanOrEqualTo(gap, Duration.zero))) {
		return {
			shortText: CHECK_DEPARTURE,
			text: CHECK_DEPARTURE,
			tone: Option.some<Tone>('warning'),
			was: shrankWas(change)
		}
	}
	const span = Option.match(change.duration, {onNone: Function.constant(''), onSome: spanOf})
	return {
		shortText: span,
		text: `${span} to change`,
		tone: Option.liftPredicate<Tone>('warning', () => change.status === 'tight'),
		was: shrankWas(change)
	}
}

function timelineChangeOf(
	change: Change,
	steps: {readonly feeder: Step; readonly next: Step},
	now: DateTime.Utc,
	options: {readonly current: boolean}
) {
	const nextPost = postFacts(steps.next, now, options)
	const words = changeSummary(change)
	const nextCancelled = steps.next.phase === 'cancelled'
	return {
		active:
			steps.feeder.phase === 'landed' &&
			(steps.next.phase === 'gate' || steps.next.phase === 'boarding') &&
			change.status !== 'cancelled' &&
			change.status !== 'missed',
		booked: change.booked,
		duration: change.duration,
		elsewhere: !samePlace(change.feeder.to, change.next.from),
		endsAt: change.endsAt,
		feeder: {
			alights: alightsAt(steps.feeder, now, options),
			arrives: clockIn(arrivalOf(change.feeder), change.feeder.to.timeZone),
			arrivesWas: arrivesWas(steps.feeder),
			post: postOf(change.feeder)
		},
		fromId: change.feeder.id,
		id: `${change.feeder.id}->${change.next.id}`,
		kind: 'change' as const,
		next: {
			departs: clockIn(departureOf(change.next), change.next.from.timeZone),
			departsAt: departureOf(change.next),
			departsWas: Option.liftPredicate(
				clockIn(change.next.departs, change.next.from.timeZone),
				() => !nextCancelled && delayOf(change.next) >= 1
			),
			gate: nextPost.gate,
			id: change.next.id,
			mode: change.next.mode,
			number: titleOf(change.next),
			post: postOf(change.next),
			seen: nextPost.seen
		},
		past: Array.contains(['airborne', 'taxiing', 'landed'] as const, steps.next.phase),
		shortText: words.shortText,
		startsAt: change.startsAt,
		station: change.feeder.to.name,
		status: change.status,
		text: words.text,
		toId: change.next.id,
		toStation: change.next.from.name,
		tone: words.tone,
		was: words.was
	} satisfies TimelineChange
}

function legFromStep(
	step: Step,
	changes: {readonly incoming: Option.Option<TimelineChange>; readonly onward: Option.Option<TimelineChange>},
	now: DateTime.Utc,
	options: {readonly current: boolean}
) {
	const cancelled = step.phase === 'cancelled'
	const posts = postFacts(step, now, options)
	const late = lateOf(step, now)
	const departs = clockIn(departureOf(step.ride), step.ride.from.timeZone)
	const lands = clockIn(arrivalOf(step.ride), step.ride.to.timeZone)

	return {
		alights: alightsAt(step, now, options),
		// Beside its departure, an earlier clock says by itself that a night passes; any other change of day is told.
		arrives:
			daysBetween(departureOf(step.ride), step.ride.from.timeZone, arrivalOf(step.ride), step.ride.to.timeZone) === 1 &&
			lands < departs
				? lands
				: arrivalClockOf(step.ride),
		arrivesAt: arrivalOf(step.ride),
		arrivesWas: arrivesWas(step),
		// Its arrival passed and it is still under way.
		arriving: stillArriving(step, now),
		boarding: pipe(
			step.ride.boardingAt,
			Option.filter(() => step.phase === 'gate' && step.ride.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(step.ride), step.ride.from.timeZone))
		),
		// Under way or still to leave, even one that drops the stop.
		boards: posts.boards,
		coach: step.ride.reservation.coach,
		departs,
		departsAt: departureOf(step.ride),
		departsWas: Option.liftPredicate(
			clockIn(step.ride.departs, step.ride.from.timeZone),
			() => !cancelled && delayOf(step.ride) >= 1
		),
		failed: posts.failed,
		from: step.ride.from.name,
		fromMapUrl: mapsLink(step.ride.from),
		gate: posts.gate,
		id: step.ride.id,
		incoming: changes.incoming,
		late,
		lateText: Option.map(late, lateWords),
		missed: step.missed,
		mode: step.ride.mode,
		number: titleOf(step.ride),
		onward: Option.filter(changes.onward, () => !cancelled),
		overdue: pipe(
			step.gate.statusCheckedAt,
			Option.filter(() => posts.going && step.gate.statusStale),
			Option.orElse(() =>
				Option.filter(
					step.gate.checkedAt,
					() => posts.boards && step.gate.stale && Option.isNone(step.gate.statusCheckedAt)
				)
			)
		),
		pace: step.pace,
		past: step.phase === 'landed',
		phase: step.phase,
		// Where it is boarded, as a train's platform or a flight's gate.
		post: postOf(step.ride),
		ride: step.ride,
		seat: step.ride.reservation.seat,
		// The platform last reported and when, once nobody can say it still holds.
		seen: posts.seen,
		step,
		// Its departure passed and it has not left.
		still: stillBoarding(step),
		symbol: MODE_GLYPHS[step.ride.mode],
		to: step.ride.to.name,
		toCity: destinationOf(step.ride),
		toMapUrl: mapsLink(step.ride.to),
		trackUrl: Option.liftPredicate('https://www.flixbus.it/track/', () => step.ride.mode === 'bus')
	}
}

export type Leg = ReturnType<typeof legFromStep>

// One travel day's ordered timeline of rides and changes, built once from `timelineOf`.
export function dayTimeline(day: Journey, now: DateTime.Utc, options: UpdateOptions) {
	const resolved = {current: options.current !== false}
	const timeline = timelineOf(day, now, resolved)
	const changes = Array.map(timeline.steps, (step, index) =>
		Option.flatMap(step.onward, change =>
			pipe(
				timeline.steps,
				Array.get(Number.increment(index)),
				Option.map(next => timelineChangeOf(change, {feeder: step, next}, now, resolved))
			)
		)
	)
	const legs = Array.map(timeline.steps, (step, index) =>
		legFromStep(
			step,
			{
				incoming: index > 0 ? Option.flatten(Array.get(changes, Number.decrement(index))) : Option.none(),
				onward: Option.flatten(Array.get(changes, index))
			},
			now,
			resolved
		)
	)
	return {active: timeline.active, legs, timeline}
}
