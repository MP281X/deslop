import {Array, DateTime, Function, HashSet, Option, Order, Record, String, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {dateOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightList, FlightPhase} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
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
import {changeWords, departureTimes, inSpan, troubleOf} from '#itinerary/shared.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {boardsAt, delayOf, divertedOf, spanLabel, stepOf} from '#journey/shared.ts'

// The facts the strip keeps first when it has room for fewer.
const STRIP_RANK: Record.ReadonlyRecord<string, number> = {
	Boarding: 0,
	Gate: 1,
	Group: 4,
	Platform: 1,
	Seat: 2,
	Seats: 2,
	Terminal: 3
}

const PASS_PHASES: Partial<Record.ReadonlyRecord<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// A train has no boarding or taxiing: it waits at its platform, then the traveller is on it.
const TRAIN_PHASES: Partial<Record.ReadonlyRecord<FlightPhase, string>> = {airborne: 'On the train'}

export type BoardingPass = ReturnType<typeof boardingPass>

// A line of the pass under its hero: its name, a quiet line under it, its time or seat, and colour when something is wrong with it.
export type PassRow = {
	readonly id: string
	readonly name: string
	readonly status: Option.Option<ProblemStatus>
	readonly subtitle: string
	readonly value: Option.Option<string>
}

// The secondary place label under a route's code: full station name for trains, else the city when distinct from the airport code; none when the code already is that name.
export function endCity(pass: BoardingPass, end: Omit<BoardingPass['from'], 'was'>) {
	const name = pass.train ? end.name : end.city
	return end.code === name ? '' : name
}

// A fact the pass knows, none when it does not.
function fact(label: string, value: Option.Option<string>) {
	return Option.map(value, found => ({label, value: found}))
}

export type PassFact = {readonly label: string; readonly value: string}

// The strip's facts for its width, each a single short value in the pass's own order, and the rest as rows under it: four on a phone, three beside the list. When it has room for fewer, it keeps boarding, the gate or platform and the seat before the terminal and the group.
export function passFacts(
	pass: {readonly details: readonly PassFact[]; readonly facts: readonly PassFact[]},
	room: number
) {
	const short = Array.filter(pass.facts, found => found.value.length <= 14)
	const kept = pipe(
		short,
		Array.sortWith(
			found => pipe(STRIP_RANK, Record.get(found.label), Option.getOrElse(Function.constant(9))),
			Order.Number
		),
		Array.take(room),
		Array.map(found => found.label),
		HashSet.fromIterable
	)
	return {
		details: [...Array.filter(pass.facts, found => !HashSet.has(kept, found.label)), ...pass.details],
		strip: Array.filter(short, found => HashSet.has(kept, found.label))
	}
}

// What the pass counts down to next on the phone's clock: boarding when the pass prints it, the departure, then the arrival; none once it arrived or will not go.
function countdownOf(flight: Flight, now: DateTime.Utc, options: {readonly train: boolean}) {
	return pipe(
		Array.findFirst(
			[
				...pipe(
					flight.boardingAt,
					Option.filter(() => !options.train),
					Option.as({at: boardsAt(flight), words: 'Boarding'}),
					Option.toArray
				),
				{at: departureOf(flight), words: 'Departs'},
				{at: arrivalOf(flight), words: options.train ? 'Arrives' : 'Lands'}
			],
			step => DateTime.isGreaterThan(step.at, now)
		),
		Option.filter(() => !cancelledOf(flight) && !divertedOf(flight)),
		Option.map(step => `${step.words} ${inSpan(DateTime.distance(now, step.at))}`)
	)
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	options: {readonly documents?: readonly FlightDocument[]} = {}
) {
	const train = flight.mode === 'train'
	const ends = endsOf(flight)
	const problem = troubleOf(flight, now)
	const several = flight.travellers.length > 1
	const seats = travellersLine(flight, traveller => traveller.seat)
	// What is known about the leg, each once and each a single value: the short ones on the pass's strip, the rest under it. Boarding is the printed time moved by any delay; a train has none of its own.
	const known = Array.getSomes([
		fact(
			'Boarding',
			pipe(
				flight.boardingAt,
				Option.filter(() => !train),
				Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
			)
		),
		fact(
			'Terminal',
			pipe(
				flight.live,
				Option.flatMap(live => live.departureTerminal),
				Option.filter(() => !train)
			)
		),
		fact(postOf(flight), gateAt(flight, now).current),
		fact(Option.exists(seats, String.includes(',')) ? 'Seats' : 'Seat', seats),
		fact(
			'Group',
			Option.filter(
				travellersLine(flight, traveller => traveller.boardingGroup),
				() => !train
			)
		)
	])
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => doc.flightId === flight.id
	)
	const times = departureTimes(flight)
	return {
		airline: flight.airline,
		// The onward leg and the change to it; a cancelled, diverted or stale onward leg says so instead of a change that will not happen.
		connection: Option.map(onwardOf(flight, flights), to => {
			const change = changeWords(flight, to)
			const trouble = troubleOf(to, now)
			return {
				id: 'connection',
				name: `${titleOf(to)} to ${cityOf(to.to)}`,
				status: pipe(
					trouble,
					Option.map(issue => issue.status),
					Option.orElse(() => Option.liftPredicate('warning' as const, () => change.tight))
				),
				subtitle: Option.match(trouble, {
					onNone: () => line([Option.some(change.label), change.was]),
					onSome: issue => issue.reason
				}),
				target: to.id,
				value: Option.some(clockIn(departureOf(to), to.from.timeZone))
			}
		}),
		// What the pass counts down to, under its status.
		countdown: countdownOf(flight, now, {train}),
		details: Option.toArray(
			fact(
				'Aircraft',
				Option.flatMap(flight.live, live => live.aircraft)
			)
		),
		documents: Array.map(matchingDocs, (doc, index) => {
			const kind = doc.mime === 'application/pdf' ? 'Ticket PDF' : 'Ticket image'
			return {id: doc.id, label: matchingDocs.length === 1 ? kind : `${kind} ${index + 1}`, mime: doc.mime}
		}),
		facts: known,
		from: {
			city: cityOf(flight.from),
			code: ends.from,
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant('')),
			// The departure as booked, struck through beside the one now expected once it moved.
			was: times.was
		},
		line: `${dateOf(flight)} · ${spanLabel(DateTime.distance(departureOf(flight), arrivalOf(flight)))}`,
		// What the flight is doing now, with any delay beside it: the pass's headline.
		status: pipe(
			problem,
			Option.map(trouble => ({problem: trouble.status, text: trouble.reason})),
			Option.orElse(() =>
				Option.map(flight.live, () => {
					const phase = stepOf([flight], now).phase
					if (phase === 'landed') return {problem: undefined, text: train ? 'Arrived' : 'Landed'}
					const text = Option.fromUndefinedOr((train ? TRAIN_PHASES : PASS_PHASES)[phase])
					const minutes = delayOf(flight)
					if (minutes >= 5) {
						return {problem: 'warning' as const, text: line([text, Option.some(`Delayed ${minutes} min`)])}
					}
					return {problem: undefined, text: Option.getOrElse(text, Function.constant('On time'))}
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
		travellers: Array.flatMap(flight.travellers, (traveller, index) => {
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
