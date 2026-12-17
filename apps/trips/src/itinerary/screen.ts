import {Array, DateTime, Duration, HashMap, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {STATUS, clockIn, inZone, spanOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'

import {bookedPlaces, postMove, stationChange} from './shared.ts'

import {boardOf, comingOf, flightIndex, journeyOf, openedDay, pastOf} from '#connections/shared.ts'
import type {DocumentId, Flight, FlightDocument, FlightId, FlightList, FlightPhase, Mode} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	gateAt,
	mapsLink,
	moved,
	postOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {boardsAt, changeOf, legIndexOf, stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const DOCUMENT_KINDS = {
	'application/pdf': {label: 'Ticket PDF', symbol: 'doc.text'},
	'application/vnd.apple.pkpass': {label: 'Wallet pass', symbol: 'ticket'},
	'image/jpeg': {label: 'Ticket image', symbol: 'photo'}
} as const

export type Leg = ReturnType<typeof legOf>
export type TripDay = ReturnType<typeof daySection>
export type TripDocument = {
	readonly id: DocumentId
	readonly label: string
	readonly mime: FlightDocument['mime']
	readonly saved: boolean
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
	return mode === 'train' ? 'On the train' : 'On the bus'
}

function legStatus(mode: Mode, phase: FlightPhase, options: {readonly stale: boolean}) {
	if (phase === 'cancelled') return {state: 'error', text: STATUS.cancelled} satisfies LegState
	if (phase === 'diverted') return {state: 'error', text: 'Diverted'} satisfies LegState
	if (phase === 'landed') return {state: 'inactive', text: ''} satisfies LegState
	if (options.stale || phase === 'gate') return {state: 'progress', text: ''} satisfies LegState
	return {state: 'progress', text: activePhaseWords(mode, phase)} satisfies LegState
}

export type UpdateOptions = {readonly current?: boolean; readonly renumbered?: readonly FlightId[]}

function legOf(day: Journey, index: number, now: DateTime.Utc, options: UpdateOptions) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const current = options.current !== false
	const step = stepOf([flight], now)
	const state = legStatus(flight.mode, step.phase, {stale: step.gate.stale || !current})
	const cancelled = step.phase === 'cancelled'
	const going = state.state === 'progress'
	const number = titleOf(flight)
	const gate = pipe(
		flight.mode === 'bus' ? step.gate.current : step.gate.lastKnown,
		Option.filter(() => going),
		Option.map(value => ({
			changed: Option.exists(flight.live, live => Option.exists(live.previousGate, old => old !== value)),
			label: postOf(flight),
			value
		}))
	)
	const overdue = pipe(
		step.gate.checkedAt,
		Option.filter(() => going && step.gate.stale),
		Option.map(at => `${number} last checked ${inZone(at, 'day')} at ${inZone(at, 'minute')}`)
	)

	const overnight = daysBetween(
		departureOf(Array.headNonEmpty(day)),
		Array.headNonEmpty(day).from.timeZone,
		departureOf(flight),
		flight.from.timeZone
	)
	const departs = `${clockIn(departureOf(flight), flight.from.timeZone)}${overnight > 0 ? ` +${overnight}` : ''}`
	const arrives = arrivalClockOf(flight)
	const duration = spanOf(DateTime.distance(departureOf(flight), arrivalOf(flight)))

	const places = bookedPlaces(flight)
	const carriage = pipe(places.coaches, Array.join(' · '), Option.liftPredicate(String.isNonEmpty))
	const seat = pipe(places.seats, Array.join(', '), Option.liftPredicate(String.isNonEmpty))

	const onward = pipe(
		day,
		Array.get(Number.increment(index)),
		Option.filter(next => !cancelledOf(next) && !cancelled),
		Option.map(next =>
			pipe(
				changeOf(flight, next),
				Option.filter(change => Duration.isPositive(change.now)),
				Option.match({
					onNone: () => ({instruction: 'Connection at risk', tight: true, wait: ''}),
					onSome: change => ({
						instruction: pipe(
							stationChange(flight, next),
							Option.orElse(() =>
								pipe(
									Option.all({
										from: Option.flatMap(flight.live, Struct.get('arrivalPlatform')),
										to: DateTime.isGreaterThanOrEqualTo(now, departureOf(next))
											? gateAt(next, now).lastKnown
											: gateAt(next, now).current
									}),
									Option.filter(() => flight.mode === 'train' && next.mode === 'train' && current),
									Option.map(posts => postMove('Platform', posts.from, posts.to))
								)
							),
							Option.getOrElse(() => (flight.mode === 'train' && next.mode === 'train' ? 'Change trains' : 'Change'))
						),
						tight: change.tight,
						wait: spanOf(change.now)
					})
				})
			)
		)
	)

	return {
		arrivalPlatform: pipe(
			flight.live,
			Option.flatMap(Struct.get('arrivalPlatform')),
			Option.filter(() => flight.mode === 'train' && state.state !== 'error')
		),
		arrives,
		arrivesChanged: !cancelled && moved(flight.arrives, arrivalOf(flight)),
		boarding: pipe(
			flight.boardingAt,
			Option.filter(() => step.phase === 'gate' && flight.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
		),
		boardingChanged: Option.exists(flight.boardingAt, booked => moved(booked, boardsAt(flight))),
		carriage,
		departs,
		departsChanged: !cancelled && moved(flight.departs, departureOf(flight)),
		duration,
		from: flight.from.name,
		fromMapUrl: mapsLink(flight.from, 'place'),
		fromShort: Option.getOrElse(flight.from.code, () => flight.from.name),
		gate,
		id: flight.id,
		inFlight: step.phase === 'airborne' || step.phase === 'taxiing',
		number,
		numberChanged: !cancelled && Array.contains(options.renumbered ?? [], flight.id),
		onward,
		overdue,
		past: step.phase === 'landed',
		seat,
		state,
		stops: pipe(
			flight.live,
			Option.flatMap(Struct.get('stops')),
			Option.getOrElse(Array.empty),
			Array.map((stop, position) => ({
				id: `stop-${position}`,
				name: stop.name,
				time: clockIn(stop.at, flight.from.timeZone)
			}))
		),
		symbol: MODE_SYMBOLS[flight.mode],
		to: flight.to.name,
		toMapUrl: mapsLink(flight.to, 'place'),
		toShort: Option.getOrElse(flight.to.code, () => flight.to.name),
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
	if (Array.some(legs, leg => Option.exists(leg.onward, Struct.get('tight')))) {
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
	const badge = options.coming ? sidebarBadge(legs) : Option.none<LegState>()
	return {
		active: activeFlight.id,
		badge,
		coming: options.coming,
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
		symbol: MODE_SYMBOLS[activeFlight.mode],
		title
	}
}

// A file can be linked to more than one leg. Only a link to this leg makes it a choice.
function legDocuments(documents: readonly FlightDocument[], flight: Flight, saved: readonly DocumentId[]) {
	const tickets = Array.filter(documents, doc => doc.flightId === flight.id)
	if (Array.isReadonlyArrayEmpty(tickets)) return []
	const kept = HashSet.fromIterable(saved)
	const pass = flight.mode === 'flight' && Array.some(flight.travellers, Struct.get('boardingPass'))
	return Array.map(tickets, (doc, index) => {
		const meta = DOCUMENT_KINDS[doc.mime]
		const label = pass && doc.mime !== 'application/vnd.apple.pkpass' ? 'Boarding pass' : meta.label
		return {
			id: doc.id,
			label: tickets.length === 1 ? label : `${meta.label} ${Number.increment(index)}`,
			mime: doc.mime,
			saved: HashSet.has(kept, doc.id),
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
	options: UpdateOptions & {
		readonly followDay?: boolean
		readonly saved?: readonly DocumentId[]
		readonly target?: Option.Option<FlightId>
	} = {}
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
	const requested = pipe(
		options.target ?? Option.none<FlightId>(),
		Option.orElse(() => Option.map(boardOf(flights, now), Struct.get('id'))),
		Option.orElse(() => Option.map(Array.head(sections), Struct.get('active')))
	)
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

	// A Live Activity links to its journey's stable first leg. Only a
	// deliberate leg selection should pin a ticket through a connection.
	const focus = options.followDay === true ? Option.map(selected, Struct.get('active')) : requested
	const overdue = Array.flatMap(upcoming, day => Array.getSomes(Array.map(day.legs, Struct.get('overdue'))))
	const notice = Option.liftPredicate(`Live updates overdue. ${Array.join(overdue, '. ')}.`, () =>
		Array.isReadonlyArrayNonEmpty(overdue)
	)
	return {
		coming: coming.length,
		count: HashSet.size(active) + pastFlights.length,
		documents: pipe(
			focus,
			Option.flatMap(id => HashMap.get(flightIndex(flights).byId, id)),
			Option.match({onNone: () => [], onSome: flight => legDocuments(documents, flight, options.saved ?? [])})
		),
		focus,
		notice,
		past,
		sections,
		selected,
		upcoming
	}
}
