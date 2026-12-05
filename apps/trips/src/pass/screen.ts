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

export type BoardingPass = ReturnType<typeof boardingPass>

// What the day asks of the traveller as plain facts: when to be at the airport, boarding, then the terminal, gate and seat; and a plane flying in late, which is not a fact but a warning.
export function dayFacts(pass: BoardingPass) {
	return {
		facts: [
			...pipe(
				pass.steps,
				Array.filter(step => step.item.id === 'airport-by'),
				Array.map(step => ({label: step.item.title, value: step.item.trailing ?? '—'}))
			),
			{
				label: Boolean.match(pass.boarding.estimated, {
					onFalse: Function.constant('Boarding'),
					onTrue: Function.constant('Estimated boarding')
				}),
				value: Array.join(
					Array.getSomes([
						Option.some(pass.boarding.time),
						Option.map(Option.fromUndefinedOr(pass.boarding.was), was => `was ${was}`),
						Option.fromUndefinedOr(pass.boarding.left)
					]),
					' · '
				)
			},
			...pass.facts
		],
		late: pipe(
			pass.steps,
			Array.filter(step => step.item.id === 'inbound'),
			Array.flatMap(step => Option.toArray(Option.fromUndefinedOr(step.item.problem?.reason)))
		)
	}
}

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
