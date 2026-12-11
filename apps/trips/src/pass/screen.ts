import {Array, DateTime, Function, HashSet, Option, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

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
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {onwardOf} from '#itinerary/screen.ts'
import {changeWords, departureTimes, inSpan, movedFrom, troubleOf} from '#itinerary/shared.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {boardsAt, delayOf, spanLabel, stepOf} from '#journey/shared.ts'

const PASS_PHASES: Partial<Record<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// A train has no boarding or taxiing: it waits at its platform, then the traveller is on it.
const TRAIN_PHASES: Partial<Record<FlightPhase, string>> = {airborne: 'On the train'}

export type BoardingPass = ReturnType<typeof boardingPass>

// A line of the pass under its hero: its name, a quiet line under it, its time or seat, and colour when something is wrong with it.
export type PassRow = {
	readonly id: string
	readonly name: string
	readonly status: Option.Option<ProblemStatus>
	readonly subtitle: string
	readonly value: Option.Option<string>
}

// The secondary place label under a route's code: full station name for trains, else the city when distinct from the airport code.
export function endCity(pass: BoardingPass, end: BoardingPass['from']) {
	if (pass.train) return end.name
	return end.code === end.city ? '' : end.city
}

// A fact the pass knows, none when it does not.
function fact(label: string, value: Option.Option<string>) {
	return Option.map(value, found => ({label, value: found}))
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	options: {readonly documents?: readonly FlightDocument[]; readonly privateDetails: boolean}
) {
	const train = flight.mode === 'train'
	const ends = endsOf(flight)
	const boarding = boardsAt(flight)
	const problem = troubleOf(flight, now)
	const several = flight.travellers.length > 1
	// A train is boarded at its departure: it has no boarding time of its own.
	const boards = Option.liftPredicate(
		line([
			Option.some(clockIn(boarding, flight.from.timeZone)),
			pipe(
				flight.boardingAt,
				Option.flatMap(booked => movedFrom(booked, boarding, flight.from.timeZone)),
				Option.map(was => `was ${was}`)
			),
			pipe(
				DateTime.distance(now, boarding),
				Option.liftPredicate(
					() => DateTime.isGreaterThan(boarding, now) && !Option.exists(problem, issue => issue.status === 'error')
				),
				Option.map(inSpan)
			)
		]),
		() => !train
	)
	// What is known about the leg, each once: the short ones on the pass's strip, the rest under it.
	const known = Array.getSomes([
		fact(Option.contains(flight.boardingAt, boarding) ? 'Boarding' : 'Estimated boarding', boards),
		fact(
			'Terminal',
			pipe(
				flight.live,
				Option.flatMap(live => live.departureTerminal),
				Option.filter(() => !train)
			)
		),
		fact(postOf(flight), gateAt(flight, now).current),
		fact(
			'Seat',
			Option.filter(
				travellersLine(flight, traveller => traveller.seat),
				() => options.privateDetails
			)
		),
		fact(
			'Group',
			Option.filter(
				travellersLine(flight, traveller => traveller.boardingGroup),
				() => options.privateDetails && !train
			)
		)
	])
	const facts = pipe(
		known,
		Array.filter(found => found.value.length <= 14),
		Array.take(4)
	)
	const onStrip = HashSet.fromIterable(Array.map(facts, found => found.label))
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => options.privateDetails && doc.flightId === flight.id
	)
	const times = departureTimes(flight)
	return {
		airline: flight.airline,
		connection: Option.map(onwardOf(flight, flights), to => {
			const change = changeWords(flight, to)
			return {
				id: 'connection',
				name: `${titleOf(to)} to ${cityOf(to.to)}`,
				status: Option.liftPredicate('warning' as const, () => change.tight),
				subtitle: line([Option.some(change.label), change.was]),
				target: to.id,
				value: Option.some(clockIn(departureOf(to), to.from.timeZone))
			}
		}),
		details: [
			...Array.filter(known, found => !HashSet.has(onStrip, found.label)),
			...Option.toArray(
				fact(
					'Aircraft',
					Option.flatMap(flight.live, live => live.aircraft)
				)
			)
		],
		documents: Array.map(matchingDocs, (doc, index) => {
			const kind = doc.mime === 'application/pdf' ? 'Ticket PDF' : 'Ticket image'
			return {id: doc.id, label: matchingDocs.length === 1 ? kind : `${kind} ${index + 1}`, mime: doc.mime}
		}),
		facts,
		from: {
			city: cityOf(flight.from),
			code: ends.from,
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant(''))
		},
		line: `${dateOf(flight)} · ${spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))}`,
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
			Array.map(
				(stop, index) =>
					({
						id: `stop-${index}`,
						name: stop.name,
						status: Option.none(),
						subtitle: '',
						value: Option.some(clockIn(stop.at, flight.from.timeZone))
					}) satisfies PassRow
			)
		),
		// The operator is on the pass's hero, so the title is the number alone.
		title: titleOf(flight),
		to: {city: cityOf(flight.to), code: ends.to, name: flight.to.name, time: arrivalClockOf(flight)},
		train,
		// Who sits where. One traveller's seat and group are the pass's own, and their cancellation is the leg's.
		travellers: Array.flatMap(options.privateDetails ? flight.travellers : Array.empty(), (traveller, index) => {
			const cancelled = several && traveller.status === 'cancelled'
			const subtitle = line([
				Option.liftPredicate('Cancelled', () => cancelled),
				labelled(
					'Group',
					Option.filter(traveller.boardingGroup, () => several)
				),
				traveller.confirmation
			])
			if (!several && Option.isNone(traveller.name) && subtitle === '') return []
			return [
				{
					id: `traveller-${index}`,
					name: Option.getOrElse(traveller.name, Function.constant('Traveller')),
					status: Option.liftPredicate('error' as const, () => cancelled),
					subtitle,
					value: Option.filter(traveller.seat, () => several)
				} satisfies PassRow
			]
		})
	}
}
