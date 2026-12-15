import {Array, DateTime, Duration, Equal, Number, Option, Schema, Struct, pipe} from 'effect'

import {clockIn, spanOf} from '@deslop/components/format'

import type {Flight} from '#flights/contract.ts'
import {
	arrived,
	cancelledOf,
	departureOf,
	gateAt,
	lastKnownGate,
	samePlace,
	postOf,
	labelled,
	placeOf,
	isBooked
} from '#flights/shared.ts'
import {changeOf} from '#journey/shared.ts'

export type ProblemStatus = typeof ProblemStatus.Type
export const ProblemStatus = Schema.Literals(['error', 'warning'])

export type ListProblem = {reason: string; status: ProblemStatus}

// "in 25 min", "in 1h 15m", or "in 3 days" from a day out.
export function inSpan(span: Duration.Duration) {
	const hours = Duration.toHours(span)
	if (hours >= 24) {
		const days = Number.round(hours / 24, 0)
		if (days === 1) return 'in a day'
		return `in ${days} days`
	}
	return `in ${spanOf(span)}`
}

// The change from one flight to the next in words: "1h 15m to change", tight with what it was booked as.
export function changeWords(feeder: Flight, flight: Flight) {
	return Option.match(changeOf(feeder, flight), {
		onNone: () => ({label: 'Connection at risk', tight: true, was: Option.some('Inbound flight diverted')}),
		onSome: change => ({
			label: Duration.isLessThanOrEqualTo(change.now, Duration.zero)
				? 'Connection at risk'
				: `${spanOf(change.now)} to change`,
			tight: change.tight,
			was: Option.liftPredicate(`was ${spanOf(change.booked)}`, () => change.tight)
		})
	})
}

// The departure's time as it stands, with the booked time struck through once it moved five minutes or more.
export function departureTimes(flight: Flight) {
	const now = departureOf(flight)
	return {
		value: Option.some(clockIn(now, flight.from.timeZone)),
		was: Option.liftPredicate(clockIn(flight.departs, flight.from.timeZone), () =>
			pipe(DateTime.distance(flight.departs, now), Duration.abs, Duration.isGreaterThanOrEqualTo(Duration.minutes(5)))
		)
	}
}

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating before the leg arrived, said as its reason: "No update since 23:51".
export function troubleOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return Option.some<ListProblem>({reason: 'Cancelled', status: 'error'})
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

export function stationChange(feeder: Flight, flight: Flight) {
	return Option.liftPredicate(`${feeder.to.name} → ${flight.from.name}`, () => !samePlace(feeder.to, flight.from))
}

export function boardingPost(flight: Flight, now: DateTime.Utc, options: {readonly current?: boolean} = {}) {
	const gate = gateAt(flight, now)
	return pipe(
		lastKnownGate(flight, now, options),
		Option.map(last => `${last.label} ${last.value}`),
		Option.orElse(() =>
			Option.match(gate.previous, {
				onNone: () => labelled(postOf(flight), gate.current),
				onSome: old => Option.map(gate.current, current => postMove(postOf(flight), old, current))
			})
		)
	)
}

// A seat is only unique within its coach. Never infer a coach for a seat printed without one.
export function bookedPlaces(flight: Flight) {
	const places = pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.map(t => placeOf(t, flight.mode))
	)
	const groups = pipe(
		places,
		Array.map(Struct.get('coach')),
		Array.dedupe,
		Array.map(coach => ({
			coach,
			seats: pipe(
				places,
				Array.filter(p => Equal.equals(p.coach, coach)),
				Array.flatMap(p => Option.toArray(p.seat)),
				Array.dedupe
			)
		}))
	)

	return {
		coaches: Array.flatMap(groups, g => Option.toArray(g.coach)),
		seats: Array.flatMap(groups, Struct.get('seats')),
		text: pipe(
			groups,
			Array.filter(g => Option.isSome(g.coach) || Array.isReadonlyArrayNonEmpty(g.seats)),
			Array.map(g => {
				const label = Option.map(g.coach, coach => `Coach ${coach}`)
				const separator = Option.isSome(g.coach) ? ' · ' : ' · '
				return Array.join([...Option.toArray(label), ...g.seats], separator)
			}),
			Array.join(' / ')
		)
	}
}
