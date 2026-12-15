import {
	Number,
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Option,
	Order,
	Predicate,
	Record,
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
	endsOf,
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
import {boardingPost, stationChange, changeWords, departureTimes, inSpan, troubleOf} from '#itinerary/shared.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {boardsAt, delayOf, divertedOf, stepOf} from '#journey/shared.ts'

// The facts the strip keeps first when it has room for fewer.
const STRIP_RANK: Record.ReadonlyRecord<string, number> = {
	Bay: 1,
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
// Which leg of the day's journey, as every surface says it: `Leg 3 of 3`.
function legOf(position: {readonly day: readonly unknown[]; readonly index: number}) {
	return `Leg ${Number.increment(position.index)} of ${position.day.length}`
}

export function endCity(pass: BoardingPass, end: Omit<BoardingPass['from'], 'was'>) {
	const name = pass.ground ? end.name : end.city
	return end.code === name ? '' : name
}

// A fact the pass knows, none when it does not.
function fact(label: string, symbol: SymbolName, value: Option.Option<string>) {
	return Option.map(value, found => ({label, symbol, value: found}))
}

// A fact about the leg with the symbol its row leads with.
export type PassFact = {readonly label: string; readonly symbol: SymbolName; readonly value: string}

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
		Array.map(Struct.get('label')),
		HashSet.fromIterable
	)
	return {
		details: [...Array.filter(pass.facts, found => !HashSet.has(kept, found.label)), ...pass.details],
		strip: Array.filter(short, found => HashSet.has(kept, found.label))
	}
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
	const change = pipe(
		gateAt(flight, now).previous,
		Option.filter(() => phase === 'gate' || phase === 'boarding'),
		Option.map(old => `${postOf(flight)} changed from ${old}`)
	)
	if (minutes >= 5 || Option.isSome(change)) {
		return {
			arrived: false,
			problem: 'warning' as const,
			text: line([
				change,
				state,
				Option.liftPredicate(`Delayed ${spanOf(Duration.minutes(minutes))}`, () => minutes >= 5)
			])
		}
	}
	return {arrived: false, problem: undefined, text: Option.getOrElse(state, Function.constant('On time'))}
}

// The pass's headline in the system's colours: green once the leg is over, a problem's colour, else quiet, as any normal state is.
export function headlineOf(pass: BoardingPass) {
	return Option.map(
		pass.status,
		status =>
			({state: status.arrived ? 'healthy' : (status.problem ?? 'inactive'), text: status.text}) satisfies LegState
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
	const ends = endsOf(flight)
	const problem = troubleOf(flight, now)
	// The gate row already dates the report. A saved board keeps the booked status, quiet as any normal state, without claiming the leg is on time.
	const booked =
		Option.isSome(lastGate) && Option.exists(flight.live, live => live.state === 'scheduled')
			? Option.some({arrived: false, problem: undefined, text: 'Scheduled'})
			: Option.none()
	const several = flight.travellers.length > 1
	const seats = travellersLine(flight, traveller => placeLabel(traveller, flight.mode))
	// What is known about the leg, each once and each a single value: the short ones on the pass's strip, the rest under it. Boarding is the printed time moved by any delay; a train has none of its own.
	const known = Array.getSomes([
		fact(
			'Boarding',
			'clock',
			pipe(
				flight.boardingAt,
				Option.filter(() => !ground),
				Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
			)
		),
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
			postOf(flight),
			'door.left.hand.open',
			Option.filter(gate.current, () => current)
		),
		fact(Option.exists(seats, String.includes(',')) ? 'Seats' : 'Seat', 'chair', seats),
		fact(
			'Group',
			'list.bullet',
			Option.filter(
				travellersLine(flight, traveller => traveller.boardingGroup),
				() => !ground
			)
		)
	])
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => doc.flightId === flight.id
	)
	const times = departureTimes(flight)

	return {
		airline: position.day.length > 1 ? `${legOf(position)} · ${flight.airline}` : flight.airline,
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
		details: Array.getSomes([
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
		facts: known,
		from: {
			city: cityOf(flight.from),
			code: ends.from,
			name: flight.from.name,
			time: Option.getOrElse(times.value, Function.constant('')),
			// The departure as booked, struck through beside the one now expected once it moved.
			was: times.was
		},
		ground,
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
		// A train's calls between its stations once the operator reports them.
		stops: pipe(
			flight.live,
			Option.flatMap(Struct.get('stops')),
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
		// The leg in a line under its route: its date, time on board, stops, operator and place in its day, as "Fri 11 Dec · 1 h 33 min · 7 stops · Trenitalia · train 3 of 3".
		summary: line([
			Option.some(inZone(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), 'weekday')),
			Option.some(departureOf(flight).pipe(DateTime.distance(arrivalOf(flight)), spanOf)),
			pipe(
				flight.live,
				Option.flatMap(Struct.get('stops')),
				Option.filter(Array.isReadonlyArrayNonEmpty),
				Option.map(stops => `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}`)
			),
			Option.some(flight.airline),
			Option.liftPredicate(legOf(position), () => position.day.length > 1)
		]),
		symbol: MODE_SYMBOLS[flight.mode],
		// The operator is on the pass's hero, so the title is the number alone.
		title: titleOf(flight),
		to: {city: cityOf(flight.to), code: ends.to, name: flight.to.name, time: arrivalClockOf(flight)},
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
				traveller.confirmation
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
