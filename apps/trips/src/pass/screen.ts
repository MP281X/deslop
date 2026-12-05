import {Array, Boolean, DateTime, Duration, Function, Option, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {dateOf} from '#connections/shared.ts'
import type {Flight, FlightList, FlightPhase, TrackingState, TravelTime} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	cityOf,
	departureOf,
	gateAt,
	labelled,
	line,
	routeOf,
	titleOf,
	travelLabel,
	travelTo,
	travellersLine
} from '#flights/shared.ts'
import {airportByRow, codeOf, dayAt, movedOf, row} from '#itinerary/screen.ts'
import {changeWords, departureTimes, inSpan, movedFrom, significantInboundDelay, troubleOf} from '#itinerary/shared.ts'
import type {Hero} from '#itinerary/shared.ts'
import {boardsAt, delayOf, spanLabel, stepOf} from '#journey/shared.ts'

const INBOUND_STATES: Record<TrackingState, string> = {
	airborne: 'In flight',
	arrived: 'Arrived',
	cancelled: 'Cancelled',
	departed: 'Taxiing',
	diverted: 'Diverted',
	landed: 'Landed',
	scheduled: 'Scheduled'
}

const PASS_PHASES: Partial<Record<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// The line artwork from the itinerary card, drawn by both hosts as template masks.
export const MARKS = {
	gate: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAYAAABV7bNHAAACgElEQVR4nOybu07cQBSGjzdRmqSMUiUpclUipUgTKVWapEjqNFAgngTR8ByUFBSUFFAg8QI0gLg2gJCABokSWH4LG2Hw8s94xmsv+3/S0ay8Z8beT54jX2Y7Jh6kY+JBJIggQQQJIkgQ4alPcrfbfY3mgw0eW0mSHFgFEtdEyFlA89sGl3lI+meeOAmCnPdotm3weQtJez4dXGvQd3sc/DBPVKQJXkX6DhOIZWsvvxCTd7ZdmichgtYwn5espaBuvizZ7D1jNMUIEkQImWLe8zkmmEKv0LxDnGCqu16C9LUG1U4mIb1y/4hIr8U+2bWUL4gXt/JmIGnUaqBxQZmE/MfnMu5JIIxgnClIWrXI9E0QfkAq4KdVl8BIx2+VIJ/7uGk041YvSaScArUXacj5bPHknCHWEc8RX83/ePpapJ845n0zP07t+sZ4K4v88zZqzHGaAOn/0cxWOB7XY74hRNCFVSc/E3YRm4idvIWEI6vGRaScAn2pQSWMQcScxaV1NSjkKryOK/hOpJywDsOGBBEkiCBBBAkiSBBBgggSRJAgggQRJIjQ1EP70r4lq0d8VmW07nlQVHqtHsH2SqsyYtHUHXmhb7Z6pNfSmr/4/o15jhmQU6AtZxB7TvPMGiLkLIhWg7IXf4s9ctMptmOeYwbkFGhNDYKEPyVFegPbD61BWvVEETL20exbxDEr5IR1GDYkiCBBBAkiSBBBgggSRJAgggQRJIggQQQJIkgQQYIIEkSQIIIEESSIIEEECSK4PrRfcdwWu2/ImFH263QGlby3cn1XFdQ3ZMxY+/VaeZ69Aj6v8q4qpG/ImKH7Dfk7wVCgIk2QIIIEESSIIEGEKwAAAP//4ttT2gAAAAZJREFUAwBbA6SEiJZjQAAAAABJRU5ErkJggg==',
	plane:
		'data:image/png;base64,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',
	seat: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAYAAABV7bNHAAAC6klEQVR4nOycP2sUQRjG3w0SLLSxUVCCoqAxooWNGLWy0V4LwS9go+gHELQUa22FWGlvoSD4rwoWakI0ioWGpEmVJqTI5XnhAskw2dmdeXO3PDM/GCY3d5u7++078+xddjMihVpGpFBLERSgCApQBAUoggJEC+r1euNoJ4ScKEEQ8xbdLNo8fn4txFTSEgg5iW7OGb5SVdVHISSmgg57xi4IKXukPX89YxNCSusKwlRSQWvO8GkhJTbFvju3zwkpsYJmnNujWLyPCiFWghTKaRYraNYzRrlQx6SY4qsgSkFRFZRTkqV8WM0iyVIEZZFkloIUummWIiiLJItNMSWLJIuuoFySLPUrV/okSxVEn2TWghSqaZYqiD7JUlJMoU+ypArKIcks/nBInWQWgqiTbDcEKTTTzEIQdZKlpphCnWTJFcSeZFanv9AmmZUg2iTbLUEKxTSzEkSbZBYpptAmmUkFMSdZ6zPMdgKL8jS681uGVtGuyWD5j531WwyxmmLKD9kuaC/aexkw2FGvIOmmGGF5GvCMdIMbkHRPjLAUNC3d4TEkHRIDzAShrHU6fZVusA/tiRhgtkhvgj13Ft0BGSxjaC8845ex4z5JAuaChgV2zEt0t5xhPZ97ApLWJRKmazUeoK04Y6fQ7koCNBWkoIruo3vqDKu0Y6iiZYkgKAhPegTdsC5amccbW2izAV6vfvVyxhmewu+5LRFUgSfTi1auynB5gzd3vemD8ZovofNdNxK1YFc1T3QcnelhewJjeHP/mj7YcsGuW6S7tD6NSjvMFuwdBfU/9L2T4aNT7E+bDfD4JXQPPXc9anuE3fVF+ife7KJEYrFgU8W8CwRdRPfZc9ckJH2RBlBf1NuXMOW567k0hLqClP6a8wttv3PXOATOhbanvyy8ZsE+KA2gr6BNUEl6kDjZv/kM4u402S4nQfoVjB48foOcD023y0ZQLOVfUwQoggIUQQGKoABFUIAiKEARFKAICrABAAD//+PIGrgAAAAGSURBVAMAoEa/+F8lS0AAAAAASUVORK5CYII='
}

export type BoardingPass = ReturnType<typeof boardingPass>

export function heroStatus(hero: Hero) {
	return Option.getOrUndefined(
		Option.map(hero.problem, problem =>
			Boolean.match(problem === 'bad', {
				onFalse: Function.constant('warning' as const),
				onTrue: Function.constant('error' as const)
			})
		)
	)
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	travel: readonly TravelTime[],
	privateDetails = true
) {
	const day = dayAt(flight, flights, now, travel)
	const gate = gateAt(flight, now).current
	const terminal = Option.flatMap(flight.live, live => live.departureTerminal)
	const seats = travellersLine(flight, traveller => traveller.seat)
	const groups = travellersLine(flight, traveller => traveller.boardingGroup)
	const boarding = boardsAt(flight)
	const boardingTime = clockIn(boarding, flight.from.timeZone)
	const aircraft = Option.flatMap(flight.live, live => live.aircraft)
	const boarded = Option.flatMap(flight.boardingAt, booked => movedFrom(booked, boarding, flight.from.timeZone))
	const drive = travelTo(flight, travel)
	const late = Option.filter(significantInboundDelay(flight), () => day.toAirport)
	const problem = troubleOf(flight, now)
	const times = departureTimes(flight)
	const lands = movedFrom(flight.arrives, arrivalOf(flight), flight.to.timeZone)
	const facts = [
		{label: 'Terminal', value: terminal},
		{label: 'Gate', value: gate},
		...Option.toArray(Option.liftPredicate({label: 'Seat', value: seats}, () => privateDetails)),
		...Option.toArray(Option.liftPredicate({label: 'Group', value: groups}, () => privateDetails))
	]
	const travellers = pipe(
		privateDetails,
		Boolean.match({onFalse: Array.empty, onTrue: () => flight.travellers}),
		Array.flatMap((traveller, index) => {
			const detail = line([labelled('Group', traveller.boardingGroup), traveller.confirmation])
			if (
				flight.travellers.length === 1 &&
				Option.isNone(traveller.name) &&
				detail === '' &&
				traveller.status !== 'cancelled'
			) {
				return []
			}
			return [
				row(
					`traveller-${index}`,
					Option.getOrElse(traveller.name, Function.constant('Traveller')),
					detail,
					Option.getOrUndefined(traveller.seat),
					{
						problem: Boolean.match(traveller.status === 'cancelled', {
							onFalse: Function.constUndefined,
							onTrue: () => ({
								reason: line([Option.some('Cancelled'), Option.liftPredicate(detail, text => text !== '')]),
								status: 'error' as const
							})
						})
					}
				)
			]
		})
	)
	const date = dateOf(flight)
	return {
		aircraft: Option.getOrUndefined(aircraft),
		airline: flight.airline,
		airlineCode: flight.airlineCode,
		boarding: {
			estimated: !Option.contains(flight.boardingAt, boarding),
			left: pipe(
				DateTime.distance(now, boarding),
				Option.liftPredicate(
					() => DateTime.isGreaterThan(boarding, now) && !Option.exists(problem, issue => issue.status === 'error')
				),
				Option.map(inSpan),
				Option.getOrUndefined
			),
			time: boardingTime,
			was: Option.getOrUndefined(boarded)
		},
		connection: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(day.next), to => {
				const change = changeWords(flight, to)
				const target = `${titleOf(to)} to ${cityOf(to.to)}`
				return row('connection', change.label, target, clockIn(departureOf(to), to.from.timeZone), {
					glyph: 'clock',
					problem: Boolean.match(change.tight, {
						onFalse: Function.constUndefined,
						onTrue: () => ({reason: line([Option.some(target), change.was]), status: 'warning' as const})
					}),
					target: to.id
				})
			})
		),
		date,
		facts: pipe(
			facts,
			Array.some(fact => Option.isSome(fact.value)),
			Boolean.match({
				onFalse: Array.empty<{label: string; value: string}>,
				onTrue: () =>
					Array.map(facts, fact => ({label: fact.label, value: Option.getOrElse(fact.value, Function.constant('—'))}))
			})
		),
		flightNumber: titleOf(flight),
		from: {
			city: cityOf(flight.from),
			code: codeOf(flight.from),
			moved: movedOf(times.was, Option.getOrUndefined(times.value)),
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant(''))
		},
		hero: day.hero,
		incoming: Option.getOrUndefined(
			pipe(
				flight.live,
				Option.flatMap(live => Option.fromUndefinedOr(live.inbound)),
				Option.map(incoming =>
					row(
						'incoming-aircraft',
						'Incoming aircraft',
						`${incoming.from} → ${incoming.to} · ${INBOUND_STATES[incoming.state]}`,
						pipe(
							incoming.arrival,
							Option.filter(() => Option.contains(flight.from.code, incoming.to)),
							Option.map(at =>
								Boolean.match(incoming.state === 'arrived', {
									onFalse: () => `ETA ${clockIn(at, flight.from.timeZone)}`,
									onTrue: () => clockIn(at, flight.from.timeZone)
								})
							),
							Option.getOrUndefined
						),
						{glyph: 'airplane.arrival'}
					)
				)
			)
		),
		line: `${date} · ${spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))}`,
		note: Option.getOrUndefined(
			pipe(
				drive,
				Option.filter(() => day.toAirport),
				Option.map(minutes => `${flight.from.name} in ${travelLabel(Duration.toMinutes(minutes))} by car`)
			)
		),
		// What the flight is doing now, with any delay beside it.
		status: Option.match(problem, {
			onNone: () => {
				if (Option.isNone(flight.live)) return undefined
				const phase = stepOf([flight], now, []).phase
				if (phase === 'landed') return {problem: undefined, text: 'Landed'}
				const text = PASS_PHASES[phase]
				const minutes = delayOf(flight)
				if (minutes >= 5) return {problem: 'warning' as const, text: `${text ?? 'Scheduled'} · Delayed ${minutes} min`}
				return {problem: undefined, text: text ?? 'On time'}
			},
			onSome: trouble => ({problem: trouble.status, text: trouble.reason})
		}),
		steps: [
			row('boards', 'Boarding', '', boardingTime, {glyph: 'ticket', moved: movedOf(boarded, boardingTime)}),
			row('departs', 'Departs', line([Option.some(flight.from.name), aircraft]), Option.getOrUndefined(times.value), {
				glyph: 'airplane.departure',
				moved: movedOf(times.was, Option.getOrUndefined(times.value))
			}),
			row('lands', 'Lands', flight.to.name, arrivalClockOf(flight), {
				glyph: 'airplane.arrival',
				moved: movedOf(lands, arrivalClockOf(flight))
			}),
			...Array.getSomes([
				Option.liftPredicate(airportByRow(flight), () => day.toAirport),
				Option.map(problem, issue =>
					row('flight-problem', titleOf(flight), '', undefined, {glyph: 'exclamationmark.circle', problem: issue})
				),
				Option.map(late, minutes =>
					row('inbound', 'Inbound flight', '', undefined, {
						glyph: 'exclamationmark.circle',
						problem: {reason: `Plane flying in ${minutes} min late`, status: 'warning'}
					})
				)
			])
		],
		title: routeOf(flight),
		to: {
			city: cityOf(flight.to),
			code: codeOf(flight.to),
			moved: movedOf(lands, arrivalClockOf(flight)),
			name: flight.to.name,
			time: arrivalClockOf(flight)
		},
		toAirport: day.toAirport,
		travellers
	}
}
