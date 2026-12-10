import {DateTime, Duration, Number, Option, Schema, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {Flight} from '#flights/contract.ts'
import {cancelledOf, departureOf, gateAt} from '#flights/shared.ts'
import {changeOf, spanLabel} from '#journey/shared.ts'

export type ProblemStatus = typeof ProblemStatus.Type

const ProblemStatus = Schema.Literals(['error', 'warning'])

export type ListProblem = {reason: string; status: ProblemStatus}

// "in 25 min", "in 1h 15m", or "in 3 days" from a day out.
export function inSpan(span: Duration.Duration) {
	const hours = Duration.toHours(span)
	if (hours >= 24) {
		const days = Number.round(hours / 24, 0)
		if (days === 1) return 'in a day'
		return `in ${days} days`
	}
	return `in ${spanLabel(span)}`
}

// The change from one flight to the next in words: "1h 15m to change", tight with what it was booked as.
export function changeWords(feeder: Flight, flight: Flight) {
	return Option.match(changeOf(feeder, flight), {
		onNone: () => ({label: 'Connection at risk', tight: true, was: Option.some('Inbound flight diverted')}),
		onSome: change => ({
			label: `${spanLabel(change.now)} to change`,
			tight: change.tight,
			was: Option.liftPredicate(`was ${spanLabel(change.booked)}`, () => change.tight)
		})
	})
}

// A time worth striking through: it moved five minutes or more from the one booked.
export function movedFrom(booked: DateTime.Utc, now: DateTime.Utc, timeZone: string) {
	return Option.liftPredicate(clockIn(booked, timeZone), () =>
		pipe(DateTime.distance(booked, now), Duration.abs, Duration.isGreaterThanOrEqualTo(Duration.minutes(5)))
	)
}

// The departure's time as it stands, with the booked time struck through once it moved.
export function departureTimes(flight: Flight) {
	return {
		value: Option.some(clockIn(departureOf(flight), flight.from.timeZone)),
		was: movedFrom(flight.departs, departureOf(flight), flight.from.timeZone)
	}
}

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating, said as its reason.
export function troubleOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return Option.some<ListProblem>({reason: 'Cancelled', status: 'error'})
	return Option.flatMap(flight.live, live => {
		if (live.state === 'diverted') return Option.some<ListProblem>({reason: 'Diverted', status: 'error'})
		return Option.liftPredicate<ListProblem>(
			{reason: `Updated ${clockIn(live.checkedAt, flight.from.timeZone)}`, status: 'warning'},
			() => gateAt(flight, now).stale
		)
	})
}

// What a value that may be absent draws, as one element or none.
export function present<A, B>(value: Option.Option<A>, draw: (found: A) => B) {
	return Option.toArray(Option.map(value, draw))
}
