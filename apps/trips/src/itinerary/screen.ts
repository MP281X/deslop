import {Array, DateTime, Duration, HashMap, HashSet, Number, Option, Order, Schema, String, Struct, pipe} from 'effect'

import {STATUS, clockIn, inZone, spanOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'

import {bookedPlaces, changeWords} from './shared.ts'

import {comingOf, flightIndex, journeyOf, openedDay, pastOf} from '#connections/shared.ts'
import {MODE_GLYPHS} from '#day/shared.ts'
import type {DocumentId, Flight, FlightDocument, FlightId, FlightList, FlightPhase, Mode} from '#flights/contract.ts'
import {
	arrivalOf,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	ridersOf,
	lastKnownGate,
	mapsLink,
	moved,
	placeOf,
	postOf,
	reported,
	routeOf,
	titleOf
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, landingDelayOf, legIndexOf, stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const DOCUMENT_KINDS = {
	'application/pdf': {label: 'Ticket PDF', symbol: 'doc.text'},
	'application/vnd.apple.pkpass': {label: 'Wallet pass', symbol: 'ticket'},
	'image/jpeg': {label: 'Ticket image', symbol: 'photo'}
} as const

export type Leg = ReturnType<typeof legOf>
export type TripDay = ReturnType<typeof daySection>
export type TripDocument = {
	// The leg it was shared for, so a day of several legs opens each one's own.
	readonly flightId: FlightId
	readonly id: DocumentId
	readonly label: string
	readonly mime: FlightDocument['mime']
	readonly saved: boolean
	// Its name where tickets sit side by side, such as a switch between them: its train on a day of several, `FR 9611`, else its kind.
	readonly short: string
	readonly symbol: SymbolName
}

// Where the travellers sit: their seats, or a train's coach when the ticket prints no seat, which is never called a seat.
export type PlaceKind = typeof PlaceKind.Type
export const PlaceKind = Schema.Literals(['coach', 'seat'])

export type Places = {readonly kind: PlaceKind; readonly label: string; readonly value: string}

export function placesOf(flight: Flight) {
	const places = bookedPlaces(flight)
	if (Array.isReadonlyArrayNonEmpty(places.seats)) {
		return Option.some<Places>({kind: 'seat', label: places.seats.length > 1 ? 'Seats' : 'Seat', value: places.text})
	}
	return Option.liftPredicate<Places>(
		{kind: 'coach', label: places.coaches.length > 1 ? 'Coaches' : 'Coach', value: Array.join(places.coaches, ' · ')},
		() => Array.isReadonlyArrayNonEmpty(places.coaches)
	)
}

// A leg's or a day's state in the system's colours, with its words.
export type LegState = {readonly state: State; readonly text: string}

// The phase words for a leg currently in motion or boarding.
function activePhaseWords(mode: Mode, phase: FlightPhase) {
	if (mode === 'flight') {
		if (phase === 'boarding') return 'Boarding'
		if (phase === 'taxiing') return 'Taxiing'
		return 'In the air'
	}
	return 'On board'
}

function legStatus(mode: Mode, phase: FlightPhase, options: {readonly stale: boolean}) {
	if (phase === 'cancelled') return {state: 'error', text: STATUS.cancelled} satisfies LegState
	if (phase === 'diverted') return {state: 'error', text: 'Diverted'} satisfies LegState
	if (phase === 'landed') return {state: 'inactive', text: ''} satisfies LegState
	if (options.stale || phase === 'gate') return {state: 'progress', text: ''} satisfies LegState
	return {state: 'progress', text: activePhaseWords(mode, phase)} satisfies LegState
}

export const ON_TIME = 'On time'

// How late a leg runs, in the words every surface uses: `12 min late`, or `On time` while its report says so.
export function lateWords(minutes: number) {
	return minutes >= 1 ? `${spanOf(Duration.minutes(minutes))} late` : ON_TIME
}

// The minutes a leg runs late while its report is fresh, on a live or a saved board alike: its departure until it leaves, then its arrival; nothing for a leg that will not run or whose report went quiet.
function lateOf(flight: Flight, phase: FlightPhase, now: DateTime.Utc) {
	if (phase === 'cancelled' || phase === 'diverted' || Option.isNone(reported(flight, now))) {
		return Option.none<number>()
	}
	return Option.some(
		phase === 'airborne' || phase === 'taxiing' || phase === 'landed' ? landingDelayOf(flight) : delayOf(flight)
	)
}

export type UpdateOptions = {readonly current?: boolean; readonly renumbered?: readonly FlightId[]}

// What a change between two legs asks of the traveller: enough time, a tight one, or one that no longer works.
export type ChangeState = typeof ChangeState.Type
export const ChangeState = Schema.Literals(['broken', 'fine', 'tight'])

export type Change = {
	readonly number: string
	readonly state: ChangeState
	readonly text: string
	readonly wait: Option.Option<string>
}

function changeTo(flight: Flight, next: Flight) {
	const number = titleOf(next)
	if (cancelledOf(next)) {
		return {number, state: 'broken', text: 'Connection cancelled', wait: Option.none()} satisfies Change
	}
	const words = changeWords(flight, next)
	const wait = pipe(changeOf(flight, next), Option.map(Struct.get('now')), Option.filter(Duration.isPositive))
	if (Option.isNone(wait)) return {number, state: 'broken', text: words.label, wait: Option.none()} satisfies Change
	return {
		number,
		state: words.tight ? 'tight' : 'fine',
		text: words.label,
		wait: Option.map(wait, spanOf)
	} satisfies Change
}

function firstName(name: string) {
	return Array.headNonEmpty(String.split(String.trim(name), /\s+/u))
}

export function legOf(day: Journey, index: number, now: DateTime.Utc, options: UpdateOptions) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const current = options.current !== false
	const step = stepOf([flight], now)
	const state = legStatus(flight.mode, step.phase, {stale: step.gate.stale || !current})
	const cancelled = step.phase === 'cancelled'
	const going = state.state === 'progress'
	const number = titleOf(flight)
	// Only a fresh report names the platform to walk to, a bus's printed bay aside. A quiet one, or a saved board, tells what was last seen and when, never as the platform now.
	const gate = pipe(
		flight.mode === 'bus' || current ? step.gate.current : Option.none<string>(),
		Option.filter(() => going),
		Option.map(value => {
			const previous = pipe(
				flight.live,
				Option.flatMap(Struct.get('previousGate')),
				Option.filter(old => old !== value)
			)
			return {changed: Option.isSome(previous), label: postOf(flight), previous, value}
		})
	)
	const seen = pipe(
		lastKnownGate(flight, now, {current}),
		Option.filter(() => going && Option.isNone(gate)),
		Option.map(last => ({at: last.checked, label: postOf(flight), value: last.value}))
	)
	const late = lateOf(flight, step.phase, now)
	const overdue = Option.filter(step.gate.checkedAt, () => going && step.gate.stale)

	// The legs follow one another down the page, so a clock past midnight needs no day beside it.
	const departs = clockIn(departureOf(flight), flight.from.timeZone)
	const arrives = clockIn(arrivalOf(flight), flight.to.timeZone)
	const duration = spanOf(DateTime.distance(departureOf(flight), arrivalOf(flight)))
	const apart = cityOf(flight.from) !== cityOf(flight.to)

	const places = bookedPlaces(flight)
	const carriage = pipe(places.coaches, Array.join(' · '), Option.liftPredicate(String.isNonEmpty))
	const seat = pipe(places.seats, Array.join(', '), Option.liftPredicate(String.isNonEmpty))

	// Who travels, each with their own seat, by first name while that tells them apart.
	const riders = ridersOf(flight)
	const firstNames = Array.map(Array.getSomes(Array.map(riders, Struct.get('name'))), firstName)
	// By seat, as they sit side by side, whatever order the booking names them in.
	const seats = pipe(
		riders,
		Array.map(traveller => ({
			name: Option.map(traveller.name, name =>
				Array.countBy(firstNames, found => found === firstName(name)) > 1 ? name : firstName(name)
			),
			seat: placeOf(traveller, flight.mode).seat,
			traveller
		})),
		Array.sortWith(Struct.get('seat'), Option.makeOrder(Order.String))
	)

	// The change to the next leg. A next leg that will not run breaks the journey as surely as a missed one, so it always speaks; after a leg that will not run itself there is no change to make.
	const onward = pipe(
		day,
		Array.get(Number.increment(index)),
		Option.filter(() => !cancelled),
		Option.map(next => changeTo(flight, next))
	)

	return {
		arrivalPlatform: pipe(
			flight.live,
			Option.flatMap(Struct.get('arrivalPlatform')),
			Option.filter(() => flight.mode === 'train' && state.state !== 'error')
		),
		arrives,
		arrivesAt: arrivalOf(flight),
		arrivesChanged: !cancelled && moved(flight.arrives, arrivalOf(flight)),
		// The booked arrival, struck beside the late one where it moved.
		arrivesWas: Option.liftPredicate(
			clockIn(flight.arrives, flight.to.timeZone),
			() => !cancelled && moved(flight.arrives, arrivalOf(flight))
		),
		boarding: pipe(
			flight.boardingAt,
			Option.filter(() => step.phase === 'gate' && flight.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
		),
		boardingChanged: Option.exists(flight.boardingAt, booked => moved(booked, boardsAt(flight))),
		carriage,
		departs,
		departsAt: departureOf(flight),
		departsChanged: !cancelled && moved(flight.departs, departureOf(flight)),
		departsWas: Option.liftPredicate(
			clockIn(flight.departs, flight.from.timeZone),
			() => !cancelled && moved(flight.departs, departureOf(flight))
		),
		duration,
		from: flight.from.name,
		// Its cities alone, as a journey's strip names its stops.
		fromCity: cityOf(flight.from),
		fromMapUrl: mapsLink(flight.from, 'place'),
		// Its ends as a one-line row names them: codes where the booking prints them, else cities where they differ, `Bologna → Firenze`, else the stations' names.
		fromShort: Option.getOrElse(flight.from.code, () => (apart ? cityOf(flight.from) : flight.from.name)),
		gate,
		id: flight.id,
		inFlight: step.phase === 'airborne' || step.phase === 'taxiing',
		late,
		lateText: Option.map(late, lateWords),
		mode: flight.mode,
		number,
		numberChanged: !cancelled && Array.contains(options.renumbered ?? [], flight.id),
		onward,
		overdue,
		past: step.phase === 'landed',
		// Where it is boarded, as a train's platform or a flight's gate.
		post: postOf(flight),
		// Its cities, short enough for a folded row; the stations' names where both ends share a city.
		route: routeOf(flight),
		seat,
		seats,
		// The platform last reported and when, once nobody can say it still holds.
		seen,
		state,
		symbol: MODE_GLYPHS[flight.mode],
		to: flight.to.name,
		toCity: cityOf(flight.to),
		toMapUrl: mapsLink(flight.to, 'place'),
		toShort: Option.getOrElse(flight.to.code, () => (apart ? cityOf(flight.to) : flight.to.name)),
		trackUrl: Option.liftPredicate('https://www.flixbus.it/track/', () => flight.mode === 'bus')
	}
}

// The day a leg leaves, where it leaves, as the sidebar names it: "Today", "Tomorrow", else "Fri 18 Dec".
function dayWords(flight: Flight, now: DateTime.Utc) {
	const ahead = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (ahead === 0) return 'Today'
	if (ahead === 1) return 'Tomorrow'
	return inZone(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), 'weekday')
}

// A change too short to make safely, in the words the sidebar and the leg's row share.
export const TIGHT_CHANGE = 'Tight change'

// Short sidebar status indicator, only when a coming trip needs attention or is currently under way.
function sidebarBadge(legs: readonly Leg[]) {
	const failed = Array.findFirst(legs, leg => leg.state.state === 'error')
	if (Option.isSome(failed)) return Option.map(failed, Struct.get('state'))
	if (Array.some(legs, leg => Option.exists(leg.onward, change => change.state === 'broken'))) {
		return Option.some<LegState>({state: 'error', text: 'Connection at risk'})
	}
	if (Array.some(legs, leg => Option.exists(leg.onward, change => change.state === 'tight'))) {
		return Option.some<LegState>({state: 'warning', text: TIGHT_CHANGE})
	}
	return pipe(
		legs,
		Array.findFirst(leg => String.isNonEmpty(leg.state.text)),
		Option.map(Struct.get('state'))
	)
}

// One travel day (trip): its date, destination, mode symbol, status, and all legs in order.
function daySection(day: Journey, now: DateTime.Utc, options: UpdateOptions & {readonly coming: boolean}) {
	const first = Array.headNonEmpty(day)
	const last = Array.lastNonEmpty(day)
	const start = departureOf(first)
	const legs = Array.map(day, (_flight, index) => legOf(day, index, now, options))
	const activeFlight = day[legIndexOf(day, now)] ?? first
	const sameCity = cityOf(first.from) === cityOf(last.to)
	const destination = sameCity ? last.to.name : cityOf(last.to)
	const title = dayWords(first, now)
	const date = inZone(DateTime.makeZonedUnsafe(start, {timeZone: first.from.timeZone}), 'weekday')
	const badge = options.coming ? sidebarBadge(legs) : Option.none<LegState>()
	return {
		active: activeFlight.id,
		badge,
		coming: options.coming,
		date,
		destination,
		duration: spanOf(DateTime.distance(start, arrivalOf(last))),
		id: first.id,
		journey: day,
		label: Array.join(
			Array.getSomes([
				Option.some(title),
				Option.some(destination),
				Option.map(badge, Struct.get('text')),
				Option.liftPredicate('Past trip', () => !options.coming)
			]),
			', '
		),
		legs,
		past: !options.coming,
		route: sameCity ? `${first.from.name} → ${last.to.name}` : `${cityOf(first.from)} → ${cityOf(last.to)}`,
		symbol: MODE_GLYPHS[activeFlight.mode],
		title
	}
}

// A file can be linked to more than one leg. Only a link to this leg makes it a choice; on a day of several legs each names its train.
function legDocuments(
	documents: readonly FlightDocument[],
	flight: Flight,
	saved: readonly DocumentId[],
	options: {readonly named: boolean}
) {
	const tickets = Array.filter(documents, doc => doc.flightId === flight.id)
	if (Array.isReadonlyArrayEmpty(tickets)) return []
	const kept = HashSet.fromIterable(saved)
	const pass = flight.mode === 'flight' && Array.some(flight.travellers, Struct.get('boardingPass'))
	const prefix = options.named ? `${titleOf(flight)} · ` : ''
	return Array.map(tickets, (doc, index) => {
		const meta = DOCUMENT_KINDS[doc.mime]
		const label = pass && doc.mime !== 'application/vnd.apple.pkpass' ? 'Boarding pass' : meta.label
		const kind = tickets.length === 1 ? label : `${meta.label} ${Number.increment(index)}`
		const train = tickets.length === 1 ? titleOf(flight) : `${titleOf(flight)} · ${Number.increment(index)}`
		return {
			flightId: flight.id,
			id: doc.id,
			label: `${prefix}${kind}`,
			mime: doc.mime,
			saved: HashSet.has(kept, doc.id),
			short: options.named ? train : kind,
			symbol: meta.symbol
		} satisfies TripDocument
	})
}

export type Itinerary = ReturnType<typeof itinerary>

// Keep each travel day whole: coming trips soonest first, then past trips latest first under their own distinct group.
export function itinerary(
	flights: FlightList,
	now: DateTime.Utc,
	documents: readonly FlightDocument[],
	options: UpdateOptions & {readonly saved?: readonly DocumentId[]; readonly target?: Option.Option<FlightId>} = {}
) {
	const coming = comingOf(flights, now)
	const comingJourneys = pipe(
		coming,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const active = HashSet.fromIterable(Array.flatMap(comingJourneys, day => Array.map(day, Struct.get('id'))))
	const pastFlights = Array.filter(pastOf(flights, now), flight => !HashSet.has(active, flight.id))
	const pastJourneys = pipe(
		pastFlights,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const upcoming = Array.map(comingJourneys, day => daySection(day, now, {...options, coming: true}))
	const past = Array.map(pastJourneys, day => daySection(day, now, {...options, coming: false}))
	const sections = [...upcoming, ...past]
	// Only a chosen train opens its day: the clock never picks one under the person.
	const requested = options.target ?? Option.none<FlightId>()
	const selected = pipe(
		requested,
		Option.flatMap(id => openedDay(flights, id)),
		Option.flatMap(id =>
			pipe(
				sections,
				Array.findFirst(day => day.id === id),
				Option.orElse(() =>
					pipe(
						flightIndex(flights).members,
						HashMap.get(id),
						Option.map(day => daySection(day, now, {...options, coming: false}))
					)
				)
			)
		)
	)

	// The oldest report among the trains whose next one is late.
	const notice = pipe(
		upcoming,
		Array.flatMap(day => Array.getSomes(Array.map(day.legs, Struct.get('overdue')))),
		Option.liftPredicate(Array.isArrayNonEmpty),
		Option.map(Array.min(DateTime.Order)),
		Option.map(at => `No updates since ${inZone(at, 'minute')}`)
	)
	// Every ticket of the open day, its legs in order.
	const dayDocuments: readonly TripDocument[] = Option.match(selected, {
		onNone: Array.empty<TripDocument>,
		onSome: day => {
			const shared = HashSet.fromIterable(Array.map(documents, Struct.get('flightId')))
			const ticketed = Array.filter(day.journey, flight => HashSet.has(shared, flight.id))
			return Array.flatMap(day.journey, flight =>
				legDocuments(documents, flight, options.saved ?? [], {named: ticketed.length > 1})
			)
		}
	})
	return {
		coming: coming.length,
		count: HashSet.size(active) + pastFlights.length,
		documents: dayDocuments,
		focus: requested,
		notice,
		past,
		sections,
		selected,
		upcoming
	}
}
