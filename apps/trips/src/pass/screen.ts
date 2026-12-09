import {Array, DateTime, Function, HashSet, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import {dateOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightList, FlightPhase} from '#flights/contract.ts'
import {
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
	travellersLine
} from '#flights/shared.ts'
import {dayAt, movedOf, row} from '#itinerary/screen.ts'
import {changeWords, departureTimes, inSpan, movedFrom, present, troubleOf} from '#itinerary/shared.ts'
import {boardsAt, delayOf, spanLabel, stepOf} from '#journey/shared.ts'

const PASS_PHASES: Partial<Record<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// A train has no boarding or taxiing: it waits at its platform, then the traveller is on it.
const TRAIN_PHASES: Partial<Record<FlightPhase, string>> = {airborne: 'On the train'}

export type BoardingPass = ReturnType<typeof boardingPass>

// The secondary place label under a route's code: full station name for trains, else the city when distinct from the airport code.
export function endCity(pass: BoardingPass, end: BoardingPass['from']) {
	if (pass.train) return end.name
	return end.code === end.city ? '' : end.city
}

// Split day facts into at most four short high-signal boarding-pass strip items and the rest for the details list, omitting Flight/Train already carried in the pass headline.
export function splitPassFacts(pass: BoardingPass) {
	const all = Array.filter(
		[
			...present(pass.boarding, boarding => ({
				label: boarding.estimated ? 'Estimated boarding' : 'Boarding',
				value: Array.join(
					Array.getSomes([Option.some(boarding.time), Option.map(boarding.was, was => `was ${was}`), boarding.left]),
					' · '
				)
			})),
			...pass.facts
		],
		fact => fact.label !== 'Flight' && fact.label !== 'Train'
	)
	const hero = pipe(
		all,
		Array.filter(fact => fact.value !== '—' && fact.value.length <= 14),
		Array.take(4)
	)
	const heroLabels = HashSet.fromIterable(Array.map(hero, fact => fact.label))
	return {hero, rest: Array.filter(all, fact => !HashSet.has(heroLabels, fact.label))}
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	options: {readonly documents?: readonly FlightDocument[]; readonly privateDetails: boolean}
) {
	const day = dayAt(flight, flights, now)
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
	const problem = troubleOf(flight, now)
	const times = departureTimes(flight)
	const lands = movedFrom(flight.arrives, arrivalOf(flight), flight.to.timeZone)
	const number = titleOf(flight)
	const facts = [
		{label: train ? 'Train' : 'Flight', value: Option.some(number)},
		...Option.toArray(Option.liftPredicate({label: 'Terminal', value: terminal}, () => !train)),
		{label: postOf(flight), value: gate},
		...Option.toArray(Option.liftPredicate({label: 'Seat', value: seats}, () => options.privateDetails)),
		...Option.toArray(Option.liftPredicate({label: 'Group', value: groups}, () => options.privateDetails && !train))
	]
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => options.privateDetails && doc.flightId === flight.id
	)
	const documents = Array.map(matchingDocs, (doc, index) => {
		const kind = doc.mime === 'application/pdf' ? 'Ticket PDF' : 'Ticket image'
		return {id: doc.id, label: matchingDocs.length === 1 ? kind : `${kind} ${index + 1}`, mime: doc.mime}
	})
	const travellers = Array.flatMap(options.privateDetails ? flight.travellers : Array.empty(), (traveller, index) => {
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
				traveller.seat,
				{
					problem: Option.liftPredicate(
						{
							reason: line([Option.some('Cancelled'), Option.liftPredicate(detail, text => text !== '')]),
							status: 'error' as const
						},
						() => traveller.status === 'cancelled'
					)
				}
			)
		]
	})
	const date = dateOf(flight)
	return {
		aircraft,
		airline: flight.airline,
		airlineCode: flight.airlineCode,
		// A train is boarded at its departure: it has no boarding time of its own.
		boarding: Option.liftPredicate(
			{
				estimated: !Option.contains(flight.boardingAt, boarding),
				left: pipe(
					DateTime.distance(now, boarding),
					Option.liftPredicate(
						() => DateTime.isGreaterThan(boarding, now) && !Option.exists(problem, issue => issue.status === 'error')
					),
					Option.map(inSpan)
				),
				time: boardingTime,
				was: boarded
			},
			() => !train
		),
		connection: Option.map(Option.fromUndefinedOr(day.next), to => {
			const change = changeWords(flight, to)
			const target = `${titleOf(to)} to ${cityOf(to.to)}`
			return row('connection', change.label, target, Option.some(clockIn(departureOf(to), to.from.timeZone)), {
				glyph: 'clock',
				problem: Option.liftPredicate(
					{reason: line([Option.some(target), change.was]), status: 'warning' as const},
					() => change.tight
				),
				target: to.id
			})
		}),
		date,
		documents,
		facts: Array.map(facts, fact => ({label: fact.label, value: Option.getOrElse(fact.value, Function.constant('—'))})),
		flightNumber: number,
		from: {
			city: cityOf(flight.from),
			code: ends.from,
			moved: movedOf(times.was, times.value),
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant(''))
		},
		// Italo's number already names it: "Italo 8111", never "Italo · Italo 8111".
		headline: String.startsWith(number, flight.airline) ? number : `${flight.airline} · ${number}`,
		line: `${date} · ${spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))}`,
		// What the flight is doing now, with any delay beside it.
		status: pipe(
			problem,
			Option.map(trouble => ({problem: trouble.status, text: trouble.reason})),
			Option.orElse(() =>
				Option.map(flight.live, () => {
					const phase = stepOf([flight], now).phase
					if (phase === 'landed') return {problem: undefined, text: train ? 'Arrived' : 'Landed'}
					const text = (train ? TRAIN_PHASES : PASS_PHASES)[phase]
					const minutes = delayOf(flight)
					if (minutes >= 5) {
						return {problem: 'warning' as const, text: `${text ?? 'Scheduled'} · Delayed ${minutes} min`}
					}
					return {problem: undefined, text: text ?? 'On time'}
				})
			)
		),
		// A train's calls between its stations once the operator reports them.
		stops: pipe(
			flight.live,
			Option.flatMap(live => live.stops),
			Option.getOrElse(Array.empty),
			Array.map((stop, index) =>
				row(`stop-${index}`, stop.name, '', Option.some(clockIn(stop.at, flight.from.timeZone)))
			)
		),
		title: routeOf(flight),
		to: {
			city: cityOf(flight.to),
			code: ends.to,
			moved: movedOf(lands, Option.some(arrivalClockOf(flight))),
			name: flight.to.name,
			time: arrivalClockOf(flight)
		},
		train,
		travellers
	}
}
