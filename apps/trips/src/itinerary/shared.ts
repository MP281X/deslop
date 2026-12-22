import {Array, DateTime, Duration, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {STATUS, clockIn, spanOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import {MODE_GLYPHS} from '#day/shared.ts'
import type {Flight, FlightId, FlightPhase, Mode} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	gateAt,
	lastKnownGate,
	mapsLink,
	moved,
	placeOf,
	postOf,
	reported,
	ridersOf,
	routeOf,
	titleOf
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, landingDelayOf, stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

export type ProblemStatus = typeof ProblemStatus.Type
export const ProblemStatus = Schema.Literals(['error', 'warning'])

export type ListProblem = {reason: string; status: ProblemStatus}

// The change from one flight to the next in words: "1h 15m to change", tight with what it was booked as when it shrank.
export function changeWords(feeder: Flight, flight: Flight) {
	return Option.match(changeOf(feeder, flight), {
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
export function troubleOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return Option.some<ListProblem>({reason: STATUS.cancelled, status: 'error'})
	return Option.flatMap(flight.live, live => {
		if (live.state === 'diverted') return Option.some<ListProblem>({reason: 'Diverted', status: 'error'})
		return Option.liftPredicate<ListProblem>(
			{reason: `No update since ${clockIn(live.checkedAt, flight.from.timeZone)}`, status: 'warning'},
			() => gateAt(flight, now).stale && !arrived(flight, now)
		)
	})
}

// A move between two gates or platforms, such as "platform 4 → 7"; one that stays put names its post once, "platform 4".
export function postMove(label: string, from: string, to: string) {
	return from === to ? `${label} ${to}` : `${label} ${from} → ${to}`
}

// Where the travellers sit: each coach and each seat once, side by side as they sit. Never infer a coach for a seat printed without one.
export function bookedPlaces(flight: Flight) {
	const riders = ridersOf(flight)
	return {
		coaches: Array.dedupe(Array.flatMap(riders, rider => Option.toArray(placeOf(rider, flight.mode).coach))),
		seats: Array.dedupe(Array.flatMap(riders, rider => Option.toArray(placeOf(rider, flight.mode).seat)))
	}
}

// A leg's or a day's state in the system's colours, with its words.
export type LegState = {readonly state: State; readonly text: string}

// The phase words for a leg currently in motion or boarding.
function activePhaseWords(mode: Mode, phase: FlightPhase) {
	if (mode === 'flight') {
		if (phase === 'boarding') return 'Boarding'
		if (phase === 'taxiing') return 'Taxiing'
		return 'In the air'
	}
	return 'On board'
}

function legStatus(mode: Mode, phase: FlightPhase, options: {readonly stale: boolean}) {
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
function lateOf(flight: Flight, phase: FlightPhase, now: DateTime.Utc) {
	if (phase === 'cancelled' || phase === 'diverted' || Option.isNone(reported(flight, now))) {
		return Option.none<number>()
	}
	return Option.some(
		phase === 'airborne' || phase === 'taxiing' || phase === 'landed' ? landingDelayOf(flight) : delayOf(flight)
	)
}

export type UpdateOptions = {readonly current?: boolean; readonly renumbered?: readonly FlightId[]}

// What a change between two legs asks of the traveller: enough time, a tight one, or one that no longer works.
export type ChangeState = typeof ChangeState.Type
export const ChangeState = Schema.Literals(['broken', 'fine', 'tight'])

export type Change = {
	readonly number: string
	readonly state: ChangeState
	readonly text: string
	readonly wait: Option.Option<string>
}

function changeTo(flight: Flight, next: Flight) {
	const number = titleOf(next)
	if (cancelledOf(next)) {
		return {number, state: 'broken', text: 'Connection cancelled', wait: Option.none()} satisfies Change
	}
	const words = changeWords(flight, next)
	const wait = pipe(changeOf(flight, next), Option.map(Struct.get('now')), Option.filter(Duration.isPositive))
	if (Option.isNone(wait)) return {number, state: 'broken', text: words.label, wait: Option.none()} satisfies Change
	return {
		number,
		state: words.tight ? 'tight' : 'fine',
		text: words.label,
		wait: Option.map(wait, spanOf)
	} satisfies Change
}

function firstName(name: string) {
	return Array.headNonEmpty(String.split(String.trim(name), /\s+/u))
}

export function legOf(day: Journey, index: number, now: DateTime.Utc, options: UpdateOptions) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const current = options.current !== false
	const step = stepOf([flight], now)
	const state = legStatus(flight.mode, step.phase, {stale: step.gate.stale || !current})
	const cancelled = step.phase === 'cancelled'
	const going = state.state === 'progress'
	const number = titleOf(flight)
	// Only a fresh report names the platform to walk to, a bus's printed bay aside. A quiet one, or a saved board, tells what was last seen and when, never as the platform now.
	const gate = pipe(
		flight.mode === 'bus' || current ? step.gate.current : Option.none<string>(),
		Option.filter(() => going),
		Option.map(value => {
			const previous = pipe(
				flight.live,
				Option.flatMap(Struct.get('previousGate')),
				Option.filter(old => old !== value)
			)
			return {changed: Option.isSome(previous), label: postOf(flight), previous, value}
		})
	)
	const seen = pipe(
		lastKnownGate(flight, now, {current}),
		Option.filter(() => going && Option.isNone(gate)),
		Option.map(last => ({at: last.checked, label: postOf(flight), value: last.value}))
	)
	const late = lateOf(flight, step.phase, now)
	const overdue = Option.filter(step.gate.checkedAt, () => going && step.gate.stale)

	const departs = clockIn(departureOf(flight), flight.from.timeZone)
	const lands = clockIn(arrivalOf(flight), flight.to.timeZone)

	// Beside its departure, an earlier clock says by itself that a night passes; any other change of day is told.
	const arrives =
		daysBetween(departureOf(flight), flight.from.timeZone, arrivalOf(flight), flight.to.timeZone) === 1 &&
		lands < departs
			? lands
			: arrivalClockOf(flight)
	const duration = spanOf(DateTime.distance(departureOf(flight), arrivalOf(flight)))
	const apart = cityOf(flight.from) !== cityOf(flight.to)

	const places = bookedPlaces(flight)
	const carriage = pipe(places.coaches, Array.join(' · '), Option.liftPredicate(String.isNonEmpty))
	const seat = pipe(places.seats, Array.join(', '), Option.liftPredicate(String.isNonEmpty))

	// Who travels, each with their own seat, by first name while that tells them apart.
	const riders = ridersOf(flight)
	const firstNames = Array.map(Array.getSomes(Array.map(riders, Struct.get('name'))), firstName)
	const seats = Array.map(riders, traveller => ({
		name: Option.map(traveller.name, name =>
			Array.countBy(firstNames, found => found === firstName(name)) > 1 ? name : firstName(name)
		),
		seat: placeOf(traveller, flight.mode).seat,
		traveller
	}))

	// The change to the next leg. A next leg that will not run breaks the journey as surely as a missed one, so it always speaks; after a leg that will not run itself there is no change to make.
	const onward = pipe(
		day,
		Array.get(Number.increment(index)),
		Option.filter(() => !cancelled),
		Option.map(next => changeTo(flight, next))
	)

	return {
		arrivalPlatform: pipe(
			flight.live,
			Option.flatMap(Struct.get('arrivalPlatform')),
			Option.filter(() => flight.mode === 'train' && state.state !== 'error')
		),
		arrives,
		arrivesAt: arrivalOf(flight),
		arrivesChanged: !cancelled && moved(flight.arrives, arrivalOf(flight)),
		// The booked arrival, struck beside the late one where it moved.
		arrivesWas: Option.liftPredicate(
			clockIn(flight.arrives, flight.to.timeZone),
			() => !cancelled && moved(flight.arrives, arrivalOf(flight))
		),
		boarding: pipe(
			flight.boardingAt,
			Option.filter(() => step.phase === 'gate' && flight.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
		),
		boardingChanged: Option.exists(flight.boardingAt, booked => moved(booked, boardsAt(flight))),
		carriage,
		departs,
		departsAt: departureOf(flight),
		departsChanged: !cancelled && moved(flight.departs, departureOf(flight)),
		departsWas: Option.liftPredicate(
			clockIn(flight.departs, flight.from.timeZone),
			() => !cancelled && moved(flight.departs, departureOf(flight))
		),
		duration,
		from: flight.from.name,
		// Its cities alone, as a journey's strip names its stops.
		fromCity: cityOf(flight.from),
		fromMapUrl: mapsLink(flight.from, 'place'),
		// Its ends as a one-line row names them: codes where the booking prints them, else cities where they differ, `Bologna → Firenze`, else the stations' names.
		fromShort: Option.getOrElse(flight.from.code, () => (apart ? cityOf(flight.from) : flight.from.name)),
		gate,
		id: flight.id,
		inFlight: step.phase === 'airborne' || step.phase === 'taxiing',
		late,
		lateText: Option.map(late, lateWords),
		mode: flight.mode,
		number,
		numberChanged: !cancelled && Array.contains(options.renumbered ?? [], flight.id),
		onward,
		overdue,
		past: step.phase === 'landed',
		// Where it is boarded, as a train's platform or a flight's gate.
		post: postOf(flight),
		// Its cities, short enough for a folded row; the stations' names where both ends share a city.
		route: routeOf(flight),
		seat,
		seats,
		// The platform last reported and when, once nobody can say it still holds.
		seen,
		state,
		symbol: MODE_GLYPHS[flight.mode],
		to: flight.to.name,
		toCity: cityOf(flight.to),
		toMapUrl: mapsLink(flight.to, 'place'),
		toShort: Option.getOrElse(flight.to.code, () => (apart ? cityOf(flight.to) : flight.to.name)),
		trackUrl: Option.liftPredicate('https://www.flixbus.it/track/', () => flight.mode === 'bus')
	}
}

export type Leg = ReturnType<typeof legOf>
