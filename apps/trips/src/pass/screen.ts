import {Array, Boolean, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {dateOf} from '#connections/shared.ts'
import type {Flight, FlightList, FlightPhase, TravelTime} from '#flights/contract.ts'
import {
	airportByOf,
	arrivalClockOf,
	arrivalOf,
	cityOf,
	departureOf,
	endsOf,
	gateAt,
	labelled,
	line,
	postOf,
	routeOf,
	titleOf,
	travelLabel,
	travellersLine,
	travelTo
} from '#flights/shared.ts'
import {dayAt, movedOf, row} from '#itinerary/screen.ts'
import {changeWords, departureTimes, inSpan, movedFrom, present, troubleOf} from '#itinerary/shared.ts'
import type {Hero} from '#itinerary/shared.ts'
import {boardsAt, delayOf, spanLabel, stepOf} from '#journey/shared.ts'

const PASS_PHASES: Partial<Record<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// A train has no boarding or taxiing: it waits at its platform, then the traveller is on it.
const TRAIN_PHASES: Partial<Record<FlightPhase, string>> = {airborne: 'On the train'}

export type BoardingPass = ReturnType<typeof boardingPass>

// What the day asks of the traveller as plain facts: when to be at the airport or station (the one the screen shows), a flight's boarding, then the terminal, gate or platform and seat.
export function dayFacts(pass: BoardingPass, airport: BoardingPass['airportBy']) {
	return {
		facts: [
			...Option.toArray(Option.fromUndefinedOr(airport)),
			...present(pass.boarding, boarding => ({
				label: Boolean.match(boarding.estimated, {
					onFalse: Function.constant('Boarding'),
					onTrue: Function.constant('Estimated boarding')
				}),
				value: Array.join(
					Array.getSomes([
						Option.some(boarding.time),
						Option.map(Option.fromUndefinedOr(boarding.was), was => `was ${was}`),
						Option.fromUndefinedOr(boarding.left)
					]),
					' · '
				)
			})),
			...pass.facts
		]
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
	const train = flight.mode === 'train'
	const ends = endsOf(flight)
	const gate = gateAt(flight, now).current
	const terminal = Option.flatMap(flight.live, live => live.departureTerminal)
	const seats = travellersLine(flight, traveller => traveller.seat)
	const groups = travellersLine(flight, traveller => traveller.boardingGroup)
	const boarding = boardsAt(flight)
	const boardingTime = clockIn(boarding, flight.from.timeZone)
	const aircraft = Option.flatMap(flight.live, live => live.aircraft)
	const boarded = Option.flatMap(flight.boardingAt, booked => movedFrom(booked, boarding, flight.from.timeZone))
	const drive = travelTo(flight, travel)
	const problem = troubleOf(flight, now)
	const times = departureTimes(flight)
	const lands = movedFrom(flight.arrives, arrivalOf(flight), flight.to.timeZone)
	const facts = [
		...Option.toArray(Option.liftPredicate({label: 'Terminal', value: terminal}, () => !train)),
		{label: postOf(flight), value: gate},
		...Option.toArray(Option.liftPredicate({label: 'Seat', value: seats}, () => privateDetails)),
		...Option.toArray(Option.liftPredicate({label: 'Group', value: groups}, () => privateDetails && !train))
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
	// The web's airport fact: the time to be at the airport by, how long is left, and the time it was before it moved.
	const countdown = pipe(
		Option.liftPredicate(day.hero, () => day.toAirport),
		Option.map(hero => ({
			label: hero.label,
			value: Array.join(
				Array.getSomes([
					Option.some(hero.value),
					Option.map(hero.was, was => `was ${was}`),
					Option.liftPredicate(hero.right, right => right !== '')
				]),
				' · '
			)
		})),
		Option.getOrUndefined
	)
	const airportBy = pipe(
		{
			label: Boolean.match(train, {
				onFalse: Function.constant('At the airport by'),
				onTrue: Function.constant('At the station by')
			}),
			value: clockIn(airportByOf(flight), flight.from.timeZone)
		},
		Option.liftPredicate(() => day.toAirport),
		Option.getOrUndefined
	)
	const date = dateOf(flight)
	return {
		aircraft: Option.getOrUndefined(aircraft),
		airline: flight.airline,
		airlineCode: flight.airlineCode,
		airportBy,
		// A train is boarded at its departure: it has no boarding time of its own.
		boarding: Option.getOrUndefined(
			Option.liftPredicate(
				{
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
				() => !train
			)
		),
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
		countdown,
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
			code: ends.from,
			moved: movedOf(times.was, Option.getOrUndefined(times.value)),
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant(''))
		},
		// Italo's number already names it: "Italo 8111", never "Italo · Italo 8111".
		headline: Boolean.match(String.startsWith(titleOf(flight), flight.airline), {
			onFalse: () => `${flight.airline} · ${titleOf(flight)}`,
			onTrue: () => titleOf(flight)
		}),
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
				if (phase === 'landed') {
					return {
						problem: undefined,
						text: Boolean.match(train, {onFalse: Function.constant('Landed'), onTrue: Function.constant('Arrived')})
					}
				}
				const text = Boolean.match(train, {onFalse: () => PASS_PHASES, onTrue: () => TRAIN_PHASES})[phase]
				const minutes = delayOf(flight)
				if (minutes >= 5) return {problem: 'warning' as const, text: `${text ?? 'Scheduled'} · Delayed ${minutes} min`}
				return {problem: undefined, text: text ?? 'On time'}
			},
			onSome: trouble => ({problem: trouble.status, text: trouble.reason})
		}),
		// A train's calls between its stations once the operator reports them.
		stops: pipe(
			flight.live,
			Option.flatMap(live => Option.fromUndefinedOr(live.stops)),
			Option.getOrElse(Array.empty),
			Array.map((stop, index) => row(`stop-${index}`, stop.name, '', clockIn(stop.at, flight.from.timeZone)))
		),
		title: routeOf(flight),
		to: {
			city: cityOf(flight.to),
			code: ends.to,
			moved: movedOf(lands, arrivalClockOf(flight)),
			name: flight.to.name,
			time: arrivalClockOf(flight)
		},
		toAirport: day.toAirport,
		train,
		travellers
	}
}
