import {DateTime, Duration, Number, Option, Schema, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import type {Flight} from '#flights/contract.ts'
import {arrived, cancelledOf, departureOf, gateAt, samePlace, postOf, labelled} from '#flights/shared.ts'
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
			label: Duration.isLessThanOrEqualTo(change.now, Duration.zero)
				? 'Connection at risk'
				: `${spanLabel(change.now)} to change`,
			tight: change.tight,
			was: Option.liftPredicate(`was ${spanLabel(change.booked)}`, () => change.tight)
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

// Only a problem marks a row: a cancellation, a diversion, or live data that stopped updating before the leg arrived, said as its reason.
export function troubleOf(flight: Flight, now: DateTime.Utc) {
	if (cancelledOf(flight)) return Option.some<ListProblem>({reason: 'Cancelled', status: 'error'})
	return Option.flatMap(flight.live, live => {
		if (live.state === 'diverted') return Option.some<ListProblem>({reason: 'Diverted', status: 'error'})
		return Option.liftPredicate<ListProblem>(
			{reason: `Updated ${clockIn(live.checkedAt, flight.from.timeZone)}`, status: 'warning'},
			() => gateAt(flight, now).stale && !arrived(flight, now)
		)
	})
}

export function stationChange(feeder: Flight, flight: Flight) {
	return Option.liftPredicate(`${feeder.to.name} → ${flight.from.name}`, () => !samePlace(feeder.to, flight.from))
}

export function boardingPost(flight: Flight, now: DateTime.Utc) {
	const gate = gateAt(flight, now)
	return Option.match(gate.previous, {
		onNone: () => labelled(postOf(flight), gate.current),
		onSome: old => Option.map(gate.current, current => `${postOf(flight)} ${old} → ${current}`)
	})
}
