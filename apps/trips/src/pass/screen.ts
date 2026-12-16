import type {Record} from 'effect'
import {
	Number,
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Option,
	Predicate,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'

import type {DocumentId, Flight, FlightDocument, FlightList, FlightPhase} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	cityOf,
	departureOf,
	mapsLink,
	gateAt,
	isBooked,
	labelled,
	lastKnownGate,
	line,
	reported,
	postOf,
	titleOf,
	placeLabel,
	travellersLine
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {delayText, positionOf} from '#itinerary/screen.ts'
import type {LegState} from '#itinerary/screen.ts'
import {
	bookedPlaces,
	boardingPost,
	stationChange,
	changeWords,
	departureTimes,
	inSpan,
	troubleOf
} from '#itinerary/shared.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {boardsAt, delayOf, divertedOf, stepOf} from '#journey/shared.ts'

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

// A fact the pass knows, none when it does not.
function fact(label: string, symbol: SymbolName, value: Option.Option<string>) {
	return Option.map(value, found => ({label, symbol, value: found}))
}

// Where to be at a moment of the leg, beside it: the gate or platform, amber once it moved, or the seats.
export type Spot = {
	readonly changed: boolean
	readonly label: string
	readonly symbol: SymbolName
	readonly value: string
}

// What a moment is: a step before the leg leaves, such as boarding, one of its two ends, or a call on the way.
export type MomentKind = typeof MomentKind.Type
export const MomentKind = Schema.Literals(['call', 'end', 'step'])

// A moment of the leg on its clock: boarding, the departure from its station, each call on the way, the arrival; the time it was booked for, struck through once it moved, and where to be.
export type Moment = {
	readonly id: string
	readonly kind: MomentKind
	readonly name: string
	readonly spot: Option.Option<Spot>
	readonly time: string
	readonly was: Option.Option<string>
}

// What the pass counts down to next on the phone's clock: boarding when the pass prints it, the departure, then the arrival; none once it arrived or will not go.
function countdownOf(flight: Flight, now: DateTime.Utc, options: {readonly ground: boolean}) {
	return pipe(
		Array.findFirst(
			[
				...pipe(
					flight.boardingAt,
					Option.filter(() => !options.ground),
					Option.as({at: boardsAt(flight), words: 'Boarding'}),
					Option.toArray
				),
				{at: departureOf(flight), words: 'Departs'},
				{at: arrivalOf(flight), words: options.ground ? 'Arrives' : 'Lands'}
			],
			step => DateTime.isGreaterThan(step.at, now)
		),
		Option.filter(() => !cancelledOf(flight) && !divertedOf(flight)),
		Option.map(step => `${step.words} ${inSpan(DateTime.distance(now, step.at))}`)
	)
}

function statusOf(flight: Flight, now: DateTime.Utc) {
	const ground = flight.mode !== 'flight'
	const done = {arrived: true, problem: undefined, text: ground ? 'Arrived' : 'Landed'}
	// A leg nothing reports on is over once its booked arrival passed, as the list says.
	if (Option.isNone(reported(flight, now))) {
		return arrived(flight, now) ? done : {arrived: false, problem: undefined, text: 'Scheduled'}
	}
	const phase = stepOf([flight], now).phase
	if (phase === 'landed') return done
	const state = Option.fromUndefinedOr((ground ? TRAIN_PHASES : PASS_PHASES)[phase])
	const minutes = delayOf(flight)
	if (minutes >= 5) {
		return {
			arrived: false,
			problem: 'warning' as const,
			text: line([state, Option.some(`Delayed ${spanOf(Duration.minutes(minutes))}`)])
		}
	}
	return {arrived: false, problem: undefined, text: Option.getOrElse(state, Function.constant('On time'))}
}

// The pass's headline in the system's colours: green once the leg is over, a problem's colour, else quiet, as any normal state is.
export function headlineOf(pass: BoardingPass) {
	return pipe(
		pass.status,
		Option.filter(status => status.text !== 'On time' && status.text !== 'Scheduled'),
		Option.map(
			status =>
				({state: status.arrived ? 'healthy' : (status.problem ?? 'inactive'), text: status.text}) satisfies LegState
		)
	)
}

// Only airports come from a directory with verified coordinates. A station name alone is ambiguous.
function transferPoint(inbound: Flight, next: Flight, now: DateTime.Utc) {
	const airport = next.mode === 'flight' ? next.from : inbound.to
	const latitude = Option.getOrUndefined(airport.latitude)
	const longitude = Option.getOrUndefined(airport.longitude)
	if (
		Predicate.isUndefined(latitude) ||
		Predicate.isUndefined(longitude) ||
		(latitude === 0 && longitude === 0) ||
		Math.abs(latitude) > 90 ||
		Math.abs(longitude) > 180 ||
		divertedOf(inbound) ||
		divertedOf(next) ||
		cancelledOf(inbound) ||
		cancelledOf(next) ||
		!DateTime.isLessThan(now, departureOf(next)) ||
		!DateTime.between(now, {
			maximum: DateTime.addDuration(arrivalOf(inbound), Duration.hours(1)),
			minimum: DateTime.subtractDuration(arrivalOf(inbound), Duration.hours(1))
		})
	) {
		return Option.none<{latitude: number; longitude: number; name: string}>()
	}
	return Option.some({latitude, longitude, name: airport.name})
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	options: {
		// Whether the board is live; a saved one, or one kept through an outage, names its gate as last known with when it was checked.
		readonly current?: boolean
		readonly documents?: readonly FlightDocument[]
		// The tickets kept on this device, which open with no connection.
		readonly saved?: readonly DocumentId[]
	} = {}
) {
	const current = options.current ?? true
	const gate = gateAt(flight, now)
	const lastGate = lastKnownGate(flight, now, {current})
	const saved = HashSet.fromIterable(options.saved ?? [])
	const ground = flight.mode !== 'flight'
	const position = positionOf(flight, flights)
	const problem = troubleOf(flight, now)
	// The gate row already dates the report. A saved board keeps the booked status, quiet as any normal state, without claiming the leg is on time.
	const booked =
		Option.isSome(lastGate) && Option.exists(flight.live, live => live.state === 'scheduled')
			? Option.some({arrived: false, problem: undefined, text: 'Scheduled'})
			: Option.none()
	const several = flight.travellers.length > 1
	const going = !arrived(flight, now) && !cancelledOf(flight)
	// Its gate or platform while it is current and the leg still to go, amber once it moved.
	const post = pipe(
		gate.current,
		Option.filter(() => current && going),
		Option.map(
			value =>
				({
					changed: Option.isSome(gate.previous),
					label: postOf(flight),
					symbol: 'door.left.hand.open',
					value
				}) satisfies Spot
		)
	)
	const places = bookedPlaces(flight)
	const seat = pipe(
		Array.join(places.seats, ', '),
		Option.liftPredicate(String.isNonEmpty),
		Option.map(
			value =>
				({changed: false, label: places.seats.length > 1 ? 'Seats' : 'Seat', symbol: 'chair', value}) satisfies Spot
		)
	)
	const coach = pipe(places.coaches, Array.join(' · '), Option.liftPredicate(String.isNonEmpty))
	// Boarding is the printed time moved by any delay; a train has none of its own.
	const boarding = pipe(
		flight.boardingAt,
		Option.filter(() => !ground),
		Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
	)
	// With boarding ahead of it, the gate is boarding's and the seat the departure's; otherwise the departure's is the gate, and the seats go with the coach.
	const seated = Option.isSome(boarding) && Option.isNone(coach)
	const times = departureTimes(flight)
	const moments = [
		...Option.toArray(
			Option.map(
				boarding,
				time =>
					({id: 'boarding', kind: 'step', name: 'Boarding', spot: post, time, was: Option.none()}) satisfies Moment
			)
		),
		{
			id: 'from',
			kind: 'end',
			name: flight.from.name,
			spot: Option.isSome(boarding) ? Option.filter(seat, () => seated) : post,
			time: Option.getOrElse(times.value, Function.constant('')),
			was: times.was
		} satisfies Moment,
		...pipe(
			flight.live,
			Option.flatMap(Struct.get('stops')),
			Option.getOrElse(Array.empty),
			Array.map(
				(stop, index) =>
					({
						id: `stop-${index}`,
						kind: 'call',
						name: stop.name,
						spot: Option.none(),
						time: clockIn(stop.at, flight.from.timeZone),
						was: Option.none()
					}) satisfies Moment
			)
		),
		{
			id: 'to',
			kind: 'end',
			name: flight.to.name,
			spot: Option.none(),
			time: arrivalClockOf(flight),
			was: Option.none()
		} satisfies Moment
	]
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => doc.flightId === flight.id
	)

	return {
		airline: flight.airline,
		connection: Option.map(position.next, to => {
			const change = changeWords(flight, to)
			const trouble = troubleOf(to, now)
			return {
				id: 'connection',
				name: line([
					Option.some(`${titleOf(to)} to ${cityOf(to.to)}`),
					Option.filter(boardingPost(to, now, {current}), () => !cancelledOf(to))
				]),
				status: pipe(
					trouble,
					Option.map(Struct.get('status')),
					Option.orElse(() => Option.liftPredicate('warning' as const, () => change.tight))
				),
				subtitle: Option.match(trouble, {
					onNone: () => line([Option.some(change.label), change.was, stationChange(flight, to)]),
					onSome: issue => issue.reason
				}),
				target: to.id,
				value: Option.some(clockIn(departureOf(to), to.from.timeZone))
			}
		}),
		// What the pass counts down to, under its status.
		countdown: countdownOf(flight, now, {ground}),
		// In the folded detail the list's day heading is out of sight.
		day: inZone(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), 'weekday'),
		// What else is known about the leg, each once: its terminal, boarding group, the gate last known when it is no longer current, and its aircraft.
		details: Array.getSomes([
			fact(
				'Terminal',
				'location',
				pipe(
					flight.live,
					Option.flatMap(Struct.get('departureTerminal')),
					Option.filter(() => !ground)
				)
			),
			fact(
				'Group',
				'list.bullet',
				Option.filter(
					travellersLine(flight, traveller => traveller.boardingGroup),
					() => !ground
				)
			),
			Option.map(lastGate, last => ({
				label: last.label,
				symbol: 'door.left.hand.open' as const,
				value: `${last.value} · checked ${last.checked}`
			})),
			fact('Aircraft', 'airplane', Option.flatMap(flight.live, Struct.get('aircraft')))
		]),
		documents: Array.map(matchingDocs, (doc, index) => {
			const kind = (
				{
					'application/pdf': {kind: 'PDF', label: 'Ticket PDF', symbol: 'doc.text'},
					'application/vnd.apple.pkpass': {kind: 'Wallet pass', label: 'Wallet pass', symbol: 'ticket'},
					'image/jpeg': {kind: 'Image', label: 'Ticket image', symbol: 'photo'}
				} as const
			)[doc.mime]
			return {
				id: doc.id,
				// What the file is, in a word: PDF, Wallet pass, Image.
				kind: kind.kind,
				label: matchingDocs.length === 1 ? kind.label : `${kind.label} ${Number.increment(index)}`,
				saved: HashSet.has(saved, doc.id),
				symbol: kind.symbol
			}
		}),
		links: [
			...(flight.mode === 'bus'
				? [
						{
							id: 'track',
							name: 'Track on FlixBus',
							subtitle: 'Check the operator’s live tracker',
							url: 'https://www.flixbus.it/track/'
						}
					]
				: []),
			...Array.map([flight.from, flight.to], (place, index) => ({
				id: `map:${index}`,
				name: place.name,
				subtitle: line([
					Option.some(index === 0 ? 'Departure · Apple Maps' : 'Arrival · Apple Maps'),
					labelled('Bay', place.bay)
				]),
				url: mapsLink(place, 'place')
			}))
		],
		// The leg on its clock, boarding to arrival, with where to be at each moment.
		moments,
		// Where the travellers sit when the departure does not say it, after it: the coach, with its seats, or the seats alone.
		places: Option.liftPredicate(
			{coach, seat: Option.filter(seat, () => !seated)},
			found => Option.isSome(found.coach) || Option.isSome(found.seat)
		),
		// What the flight is doing now, with any delay beside it: the pass's headline.
		status: pipe(
			problem,
			Option.map(trouble => ({
				arrived: false,
				problem: trouble.status,
				text:
					trouble.status === 'warning' && delayOf(flight) >= 5
						? `${trouble.reason} · ${delayText(delayOf(flight))}`
						: trouble.reason
			})),
			Option.orElse(() => booked),
			Option.orElse(() => Option.some(statusOf(flight, now)))
		),
		symbol: MODE_SYMBOLS[flight.mode],
		// The operator is on the line under it, so the title is the number alone.
		title: titleOf(flight),
		// The same transfer is reachable from either leg, including after the day advances on arrival.
		transfer: pipe(
			position.next,
			Option.flatMap(next => transferPoint(flight, next, now)),
			Option.orElse(() =>
				pipe(
					position.day,
					Array.get(Number.decrement(position.index)),
					Option.flatMap(before => transferPoint(before, flight, now))
				)
			)
		),
		// Who travels on it.
		travellerCount: Array.countBy(flight.travellers, isBooked),
		// Who sits where. One traveller's seat and group are the pass's own, and their cancellation is the leg's.
		travellers: Array.flatMap(flight.travellers, (traveller, index) => {
			const cancelled = several && traveller.status === 'cancelled'
			const subtitle = line([
				Option.liftPredicate('Cancelled', () => cancelled),
				labelled(
					'Group',
					Option.filter(traveller.boardingGroup, () => several)
				),
				labelled('Booking', traveller.confirmation)
			])
			if (!several && Option.isNone(traveller.name) && String.isEmpty(subtitle)) return []
			return [
				{
					id: `traveller-${index}`,
					name: Option.getOrElse(traveller.name, Function.constant('Traveller')),
					status: Option.liftPredicate('error' as const, () => cancelled),
					subtitle,
					value: Option.filter(placeLabel(traveller, flight.mode), () => several)
				} satisfies PassRow
			]
		})
	}
}
