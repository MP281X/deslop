import {Array, Boolean, DateTime, Duration, Function, HashSet, Number, Option, Schema, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {boardOf, nextJourney, pastOf, upcomingOf} from '#connections/shared.ts'
import {dayLineOf, dayStepsOf, seatLine} from '#day/shared.ts'
import type {DayStep} from '#day/shared.ts'
import type {Flight, FlightList, TravelTime} from '#flights/contract.ts'
import {HORIZON, cancelledOf, daysBetween, departureOf, gateAt, postOf, shortRouteOf, titleOf} from '#flights/shared.ts'
import {boardsAt, stepOf} from '#journey/shared.ts'

// Trips' pixel-art mark, the luggage on the icon, as the PNG both hosts draw.
export const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAADUUlEQVR42u2avU8TcRjHP1dJE10LcSA5fEkw0gJDmxgIGDS6NCb+AWwMDBhxQcDFwbhgXMSEGAYGDSuLBE0wSgIJMdKhV6kK+NIiUSMvQYwDNjkH2rNAX2ivP/tr/X2TJvfS3t33k+f53nOXgpKSkpKSkpKSIOm629R1tynr9VWINt/aeg6A6WlMgGh0XpMJgCbSvMfj5eSJagDWN7biIF4gE4gK0Sd4/2EFwAIhW0VoolvA4/Hu2iZbRQg76cDFOhPg+o2rTGzXMzQ4LCUITaTxhCa26wEwjCAzUy+lAqGJNJ4KAEC/z8Glu7NSgKgQaTyTxnuaACwQmcJSJIQKu+ZzNZ4rCKfzCLruFgbBYcd8b3sLWnUdWnWd7QsZ72miq7vTWl/f2OLJ02fCM8Bh+wizozA7mhGE3xmylvt9mU/Z1d1JS9sZa317+5fQHHAU7EhZQPidoazmk+VuPM3CcAdXTplWzpTGJDg7unN7aWoHwFwJ2zrc34y5bwL0TYY1uQGUGAjhzwKygxAPIAcQfmfIGpqy5UUyCDsQ/h2AA4LwO0P4DxCWiaA976lmAPKGIAzAXPAjAL7G4wVtjYTxuQe3S+N9QKEyotDG5QGQBYQo4/IBSANClHF5AcRlroQJPB4rgWeBAoRlIjCLIQf/uRQABUABUAAUAAUgD/VNhrU7ozMlD8DWJDj0LsbnORcAg761XfvSPgWWSQU0xD+WuudcXHj0tewroGHvhtXV7wBUVlYBcOzmFACfbrWVfwtEogsdwAhAc/NZlhbfWvsS+dDb3lJWAIw9lRCIRBcaAW8CRBxKoC9q/SYoM4h8KyAdiH3fS3pXZ6YCUeywtPs+wEiTDUaq22YmEPmq3zjM0mKsaADSGs40PxQCRL9xOFVAG8UCkNcglQ+Ih7998aV5gF3Bm1SJhvQAcgXx/PXO/wZWXTX7jMeD1wsEcgUhzTvBvsmwVqPXmonJ8p6+u9SXFmNEogsdNXpsJMWtOJBvS8oCYN+AdW0sSvjNvj5Pvu1ix7gsALJOlnt6nEIZT+hQkQEcTV7Z3Fx7tfXj5+Xl5QguVxXBYGBvqX9JYfybnQvQJG0Bb41eO1KIHi8VAGlbQpRxWQFw0MlSSUlJSUlJybb+ADW+kYDg1mypAAAAAElFTkSuQmCC'

// Trips' colour among Apple's system colours, #64d2ff in the dark.
export const ACCENT = 8

// The id the rail's and the header's icon report when pressed: it opens every flight.
export const FLIGHTS = 'flights'

export const GLYPHS = {past: 'clock.arrow.circlepath', upcoming: 'airplane.departure'} as const

// fallow-ignore-next-line unused-type -- The pair rule keeps the type beside its schema; the screens read the choice through the schema.
export type When = typeof When.Type
export const When = Schema.Literals(['upcoming', 'past'])

// A leg after the day on show: "RM → NA" at 08:05, "FR 9503 · 7 · 9A 9B" on 7 Dec.
function laterOf(flight: Flight, now: DateTime.Utc, privateDetails: boolean) {
	const today = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone) === 0
	return {
		clock: clockIn(departureOf(flight), flight.from.timeZone),
		date: Boolean.match(cancelledOf(flight), {
			onFalse: () =>
				Boolean.match(today, {
					onFalse: () =>
						DateTime.format(departureOf(flight), {
							day: 'numeric',
							locale: 'en-GB',
							month: 'short',
							timeZone: flight.from.timeZone
						}),
					onTrue: Function.constant('Today')
				}),
			onTrue: Function.constant('Cancelled')
		}),
		id: flight.id,
		line: Array.join(
			[titleOf(flight), ...Option.toArray(Option.filter(seatLine(flight), () => privateDetails))],
			' · '
		),
		route: shortRouteOf(flight),
		symbol: Boolean.match(flight.mode === 'train', {
			onFalse: Function.constant('airplane'),
			onTrue: Function.constant('train.side.front.car')
		})
	}
}

// The header's facts of one leg: its gate or platform, its seats, and when a flight boards or a train departs.
export function factsOf(flight: Flight, now: DateTime.Utc, privateDetails: boolean) {
	return {
		boarding: {
			label: Boolean.match(flight.mode === 'train', {
				onFalse: Function.constant('Boards'),
				onTrue: Function.constant('Departs')
			}),
			value: clockIn(boardsAt(flight), flight.from.timeZone)
		},
		gate: Option.getOrUndefined(gateAt(flight, now).current),
		gateLabel: postOf(flight),
		id: flight.id,
		seat: Option.getOrUndefined(Option.filter(seatLine(flight), () => privateDetails))
	}
}

// The day's line from a step to the next: moving while a leg runs through its middle, else on the ground; none past either end.
function stretchOf(steps: readonly DayStep[], parts: ReturnType<typeof dayLineOf>['parts'], index: number) {
	return pipe(
		Option.all({from: Array.get(steps, index), to: Array.get(steps, index + 1)}),
		Option.map(pair => {
			const middle = DateTime.makeUnsafe(
				(DateTime.toEpochMillis(pair.from.at) + DateTime.toEpochMillis(pair.to.at)) / 2
			)
			if (
				Array.some(
					parts,
					part =>
						part.moving && DateTime.isGreaterThanOrEqualTo(middle, part.from) && DateTime.isLessThan(middle, part.to)
				)
			) {
				return 'moving' as const
			}
			return 'ground' as const
		}),
		Option.getOrUndefined
	)
}

// The coming day as a list of its steps on one line, what is done faded, the next one bold and now a dot between them, then the legs after it and those of the last thirty days.
export function homeOf(flights: FlightList, now: DateTime.Utc, privateDetails: boolean, travel: readonly TravelTime[]) {
	const next = Option.getOrUndefined(boardOf(flights, now))
	const journey = nextJourney(flights, now)
	const day = Option.map(journey, legs => {
		const steps = dayStepsOf(legs, now, travel)
		const current = Array.findFirstIndex(steps, step => DateTime.isGreaterThan(step.at, now))
		const parts = dayLineOf(legs, steps).parts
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
			above: stretchOf(steps, parts, index - 1),
			below: stretchOf(steps, parts, index),
			current: Option.contains(current, index),
			done: DateTime.isLessThanOrEqualTo(step.at, now),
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
			Array.map(flight => laterOf(flight, now, privateDetails))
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
				const facts = factsOf(flight, now, privateDetails)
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
		past: Array.map(pastOf(flights, now), flight => laterOf(flight, now, privateDetails))
	}
}

export type Home = ReturnType<typeof homeOf>
export type Next = NonNullable<Home['next']>
export type Facts = ReturnType<typeof factsOf>
