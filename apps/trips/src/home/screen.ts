import {Array, Boolean, DateTime, Duration, Function, Number, Option, Schema, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {flightWords} from '#activities/shared.ts'
import {boardOf, nextJourney, pastOf, upcomingOf} from '#connections/shared.ts'
import type {Flight, FlightList, TravelTime} from '#flights/contract.ts'
import {
	HORIZON,
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	gateAt,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {codeOf} from '#itinerary/screen.ts'
import {boardsAt, spanLabel, stepOf} from '#journey/shared.ts'

// The plane's place on the arc: the countdown to takeoff takes it a third of the way, the flight itself the rest.
const COUNTDOWN = {from: 0.08, share: 0.3}
const FLYING = {from: 0.38, share: 0.54}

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

function dayOf(flight: Flight) {
	return DateTime.format(departureOf(flight), {
		day: 'numeric',
		locale: 'en-GB',
		month: 'short',
		timeZone: flight.from.timeZone,
		weekday: 'short'
	})
}

function daysLabel(days: number, quick: readonly [string, string], suffix: string) {
	if (days <= 0) return quick[0]
	if (days === 1) return quick[1]
	return `${days} days${suffix}`
}

function laterOf(flight: Flight, now: DateTime.Utc, past: boolean) {
	const days = Boolean.match(past, {
		onFalse: () => daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone),
		onTrue: () => daysBetween(departureOf(flight), flight.from.timeZone, now, flight.from.timeZone)
	})
	return {
		flight: titleOf(flight),
		id: flight.id,
		left: Boolean.match(cancelledOf(flight), {
			onFalse: () =>
				Boolean.match(past, {
					onFalse: () => daysLabel(days, ['Today', 'Tomorrow'], ''),
					onTrue: () => daysLabel(days, ['Today', 'Yesterday'], ' ago')
				}),
			onTrue: Function.constant('Cancelled')
		}),
		route: `${codeOf(flight.from)} → ${codeOf(flight.to)}`,
		when: `${dayOf(flight)} · ${clockIn(departureOf(flight), flight.from.timeZone)}`
	}
}

// How near takeoff is: 0 a long way off, 1 once the plane has left.
function fillOf(flight: Flight, now: DateTime.Utc) {
	return Number.clamp(
		1 -
			(DateTime.toEpochMillis(departureOf(flight)) - DateTime.toEpochMillis(now)) /
				Number.max(1, Duration.toMillis(HORIZON)),
		{maximum: 1, minimum: 0}
	)
}

// The next flight on show, the flights after it, and those of the last thirty days.
export function homeOf(flights: FlightList, now: DateTime.Utc, privateDetails: boolean, travel: readonly TravelTime[]) {
	const next = Option.getOrUndefined(boardOf(flights, now))
	// The home's third fact: the way to the airport, with its time, until he is there; then the walk to the gate, with the boarding time. Other screens keep the boarding time.
	const toAirport = pipe(
		nextJourney(flights, now),
		Option.map(journey => {
			const current = stepOf(journey, now, travel)
			return {current, words: flightWords(journey, current, travel)}
		}),
		Option.filter(
			found =>
				found.current.flight.id === next?.id && (found.current.phase === 'leave' || found.current.phase === 'airport')
		)
	)
	return {
		later: pipe(
			upcomingOf(flights, now),
			Array.filter(flight => flight.id !== next?.id),
			Array.map(flight => laterOf(flight, now, false))
		),
		next: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(next), flight => ({
				arrival: {city: cityOf(flight.to), clock: arrivalClockOf(flight), code: codeOf(flight.to)},
				boarding: clockIn(boardsAt(flight), flight.from.timeZone),
				departure: {
					city: cityOf(flight.from),
					clock: clockIn(departureOf(flight), flight.from.timeZone),
					code: codeOf(flight.from)
				},
				fill: fillOf(flight, now),
				gate: Option.getOrUndefined(gateAt(flight, now).current),
				id: flight.id,
				label: pipe(
					[
						Boolean.match(daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone) <= 0, {
							onFalse: () => dayOf(flight),
							onTrue: Function.constant('')
						}),
						spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight))),
						titleOf(flight)
					],
					Array.filter(part => part !== ''),
					Array.join(' · ')
				),
				progress: pipe(
					departureOf(flight),
					DateTime.isGreaterThan(now),
					Boolean.match({
						onFalse: () =>
							FLYING.from +
							FLYING.share *
								Number.clamp(
									(DateTime.toEpochMillis(now) - DateTime.toEpochMillis(departureOf(flight))) /
										Number.max(
											1,
											DateTime.toEpochMillis(arrivalOf(flight)) - DateTime.toEpochMillis(departureOf(flight))
										),
									{maximum: 1, minimum: 0}
								),
						onTrue: () => COUNTDOWN.from + COUNTDOWN.share * fillOf(flight, now)
					})
				),
				seat: Option.getOrUndefined(
					Option.filter(
						travellersLine(flight, traveller => traveller.seat),
						() => privateDetails
					)
				),
				step: Option.match(toAirport, {
					onNone: () => ({
						label: 'Boards',
						symbol: 'figure.walk.departure',
						value: clockIn(boardsAt(flight), flight.from.timeZone)
					}),
					onSome: found => ({label: found.words.label, symbol: found.words.symbol, value: found.words.value})
				})
			}))
		),
		past: Array.map(pastOf(flights, now), flight => laterOf(flight, now, true))
	}
}

export type Home = ReturnType<typeof homeOf>
export type Next = NonNullable<Home['next']>
