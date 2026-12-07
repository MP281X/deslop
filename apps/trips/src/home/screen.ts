import {Array, DateTime, Duration, Function, HashSet, Number, Option, Schema, pipe} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {clockIn} from '@deslop/runtime/shared/format'

import {boardOf, nextJourney, pastOf, upcomingOf} from '#connections/shared.ts'
import {dayStepsOf, seatLine} from '#day/shared.ts'
import type {Flight, FlightList, Mode, TravelTime} from '#flights/contract.ts'
import {HORIZON, cancelledOf, daysBetween, departureOf, gateAt, shortRouteOf, titleOf} from '#flights/shared.ts'
import {boardsAt, stepOf} from '#journey/shared.ts'

export const MODE_SYMBOLS = {flight: 'airplane', train: 'train.side.front.car'} satisfies Record<Mode, SFSymbol>

// The id the rail's and the header's icon report when pressed: it opens every flight.
export const FLIGHTS = 'flights'

export type When = typeof When.Type
export const When = Schema.Literals(['upcoming', 'past'])

// A leg after the day on show: "RM → NA" at 08:05, "FR 9503 · 7 · 9A 9B" on 7 Dec.
function laterOf(flight: Flight, now: DateTime.Utc, options: {readonly privateDetails: boolean}) {
	const day =
		daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone) === 0
			? 'Today'
			: DateTime.format(departureOf(flight), {
					day: 'numeric',
					locale: 'en-GB',
					month: 'short',
					timeZone: flight.from.timeZone
				})
	return {
		clock: clockIn(departureOf(flight), flight.from.timeZone),
		date: cancelledOf(flight) ? 'Cancelled' : day,
		id: flight.id,
		line: Array.join(
			[titleOf(flight), ...Option.toArray(Option.filter(seatLine(flight), () => options.privateDetails))],
			' · '
		),
		route: shortRouteOf(flight),
		symbol: MODE_SYMBOLS[flight.mode]
	}
}

// The header's facts of one leg: its gate or platform, its seats, and when a flight boards or a train departs.
export function factsOf(flight: Flight, now: DateTime.Utc, options: {readonly privateDetails: boolean}) {
	return {
		boarding: {
			label: flight.mode === 'train' ? 'Departs' : 'Boards',
			value: clockIn(boardsAt(flight), flight.from.timeZone)
		},
		gate: Option.getOrUndefined(gateAt(flight, now).current),
		id: flight.id,
		seat: Option.getOrUndefined(Option.filter(seatLine(flight), () => options.privateDetails))
	}
}

// The coming day as a list of its steps on one line, the next one bold and now a dot between them, then the legs after it and those of the last thirty days.
export function homeOf(
	flights: FlightList,
	now: DateTime.Utc,
	options: {readonly privateDetails: boolean},
	travel: readonly TravelTime[]
) {
	const next = Option.getOrUndefined(boardOf(flights, now))
	const journey = nextJourney(flights, now)
	const day = Option.map(journey, legs => {
		const steps = dayStepsOf(legs, now, travel)
		const current = Array.findFirstIndex(steps, step => DateTime.isGreaterThan(step.at, now))
		// Where now sits on the line, as the row and a share of its height from the top: in the gap between the last step passed and the coming one, never behind a step's mark.
		const dot = Option.map(current, coming =>
			Option.match(Option.all({after: Array.get(steps, coming), before: Array.get(steps, coming - 1)}), {
				onNone: () => ({index: coming, share: 0}),
				onSome: pair => {
					const from = DateTime.toEpochMillis(pair.before.at)
					const gone = Number.clamp(
						(DateTime.toEpochMillis(now) - from) / Number.max(1, DateTime.toEpochMillis(pair.after.at) - from),
						{maximum: 1, minimum: 0}
					)
					if (gone < 0.5) return {index: coming - 1, share: 0.75 + gone / 2}
					return {index: coming, share: (gone - 0.5) / 2}
				}
			})
		)
		return Array.map(steps, (step, index) => ({
			current: Option.contains(current, index),
			glyph: step.listGlyph,
			id: step.flight.id,
			key: `${step.flight.id}:${index}`,
			now: pipe(
				dot,
				Option.filter(found => found.index === index),
				Option.map(found => found.share),
				Option.getOrUndefined
			),
			text: step.listText,
			time: clockIn(step.at, step.timeZone)
		}))
	})
	const nextRow = Option.flatMap(day, rows => Array.findFirst(rows, row => row.current))
	const shown = HashSet.fromIterable(
		Option.match(journey, {onNone: () => [], onSome: legs => Array.map(legs, leg => leg.id)})
	)
	return {
		day: Option.getOrUndefined(day),
		// How near the next departure is: 0 a long way off, 1 once it left.
		fill: Option.match(Option.fromUndefinedOr(next), {
			onNone: Function.constant(0),
			onSome: flight =>
				Number.clamp(
					1 -
						(DateTime.toEpochMillis(departureOf(flight)) - DateTime.toEpochMillis(now)) /
							Number.max(1, Duration.toMillis(HORIZON)),
					{maximum: 1, minimum: 0}
				)
		}),
		later: pipe(
			upcomingOf(flights, now),
			Array.filter(flight => !HashSet.has(shown, flight.id)),
			Array.map(flight => laterOf(flight, now, options))
		),
		// The web header's facts: the gate, the seats and boarding, or the next step on the way to the airport.
		next: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(next), flight => {
				const step = pipe(
					journey,
					Option.map(legs => stepOf(legs, now, travel)),
					Option.filter(
						found => found.flight.id === flight.id && (found.phase === 'leave' || found.phase === 'airport')
					)
				)
				const facts = factsOf(flight, now, options)
				return {
					...facts,
					step: pipe(
						step,
						Option.flatMap(() => nextRow),
						Option.match({onNone: () => facts.boarding, onSome: row => ({label: row.text, value: row.time})})
					)
				}
			})
		),
		past: Array.map(pastOf(flights, now), flight => laterOf(flight, now, options))
	}
}
