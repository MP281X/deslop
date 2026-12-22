import {Array, DateTime, HashMap, HashSet, Number, Option, Order, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'

import {legOf} from './shared.ts'
import type {Leg, LegState, UpdateOptions} from './shared.ts'

import {comingOf, flightIndex, journeyOf, pastOf} from '#connections/shared.ts'
import {MODE_GLYPHS} from '#day/shared.ts'
import type {DocumentId, Flight, FlightDocument, FlightId, FlightList} from '#flights/contract.ts'
import {airborneReportExpired, byDeparture, titleOf} from '#flights/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const DOCUMENT_KINDS = {
	'application/pdf': {label: 'Ticket PDF', symbol: 'doc.text'},
	'application/vnd.apple.pkpass': {label: 'Wallet pass', symbol: 'ticket'},
	'image/jpeg': {label: 'Ticket image', symbol: 'photo'}
} as const

export type TripDay = ReturnType<typeof daySection>
export type TripDocument = {
	// The leg it was shared for, so a day of several legs opens each one's own.
	readonly flightId: FlightId
	readonly id: DocumentId
	readonly label: string
	readonly mime: FlightDocument['mime']
	readonly saved: boolean
	readonly symbol: SymbolName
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

// One travel day (trip): the leg it is at, its mode symbol, what needs a look, and all legs in order.
function daySection(day: Journey, now: DateTime.Utc, options: UpdateOptions & {readonly coming: boolean}) {
	const legs = Array.map(day, (_flight, index) => legOf(day, index, now, options))
	const activeFlight = day[legIndexOf(day, now)] ?? Array.headNonEmpty(day)
	return {
		active: activeFlight.id,
		badge: options.coming ? sidebarBadge(legs) : Option.none<LegState>(),
		coming: options.coming,
		id: Array.headNonEmpty(day).id,
		journey: day,
		legs,
		// Last heard of in the air long ago, so nobody knows more: it leads nothing.
		lost: airborneReportExpired(activeFlight, now),
		symbol: MODE_GLYPHS[activeFlight.mode]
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
		return {
			flightId: flight.id,
			id: doc.id,
			label: `${prefix}${kind}`,
			mime: doc.mime,
			saved: HashSet.has(kept, doc.id),
			symbol: meta.symbol
		} satisfies TripDocument
	})
}

// Every ticket of a travel day, its legs in order; on a day of several with tickets each names its train.
export function dayDocuments(day: TripDay, documents: readonly FlightDocument[], saved: readonly DocumentId[]) {
	const shared = HashSet.fromIterable(Array.map(documents, Struct.get('flightId')))
	const named = Array.countBy(day.journey, flight => HashSet.has(shared, flight.id)) > 1
	return Array.flatMap(day.journey, flight => legDocuments(documents, flight, saved, {named}))
}

const BY_DAY = Order.mapInput(byDeparture, (day: TripDay) => Array.headNonEmpty(day.journey))

export type Itinerary = ReturnType<typeof itinerary>

// Every travel day whole, in the order it is travelled.
export function itinerary(
	flights: FlightList,
	now: DateTime.Utc,
	options: UpdateOptions & {readonly target?: Option.Option<FlightId>} = {}
) {
	const comingJourneys = pipe(
		comingOf(flights, now),
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const active = HashSet.fromIterable(Array.flatMap(comingJourneys, day => Array.map(day, Struct.get('id'))))
	const pastJourneys = pipe(
		pastOf(flights, now),
		Array.filter(flight => !HashSet.has(active, flight.id)),
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const upcoming = Array.map(comingJourneys, day => daySection(day, now, {...options, coming: true}))
	const past = Array.map(Array.reverse(pastJourneys), day => daySection(day, now, {...options, coming: false}))
	const current = Array.filter(upcoming, day => !day.lost)
	const listed = Array.sort([...past, ...upcoming], BY_DAY)
	const selected = pipe(
		options.target ?? Option.none<FlightId>(),
		Option.flatMap(id => HashMap.get(flightIndex(flights).members, id)),
		Option.map(journey =>
			pipe(
				listed,
				Array.findFirst(day => day.id === Array.headNonEmpty(journey).id),
				Option.getOrElse(() => daySection(journey, now, {...options, coming: false}))
			)
		)
	)
	return {
		// A link can name a trip too old to be listed; it goes on top.
		days: Option.exists(selected, day => !Array.contains(listed, day))
			? [...Option.toArray(selected), ...listed]
			: listed,
		// The trip Trips opens on: the first with a leg still to arrive, else the last one travelled.
		next: pipe(
			current,
			Array.findFirst(day => Array.some(day.legs, leg => !leg.past)),
			// A trip that just arrived still leads for its hour.
			Option.orElse(() => Array.head(current)),
			Option.orElse(() => Array.last(past))
		),
		// The oldest report among the trains whose next one is late.
		notice: pipe(
			upcoming,
			Array.flatMap(day => Array.getSomes(Array.map(day.legs, Struct.get('overdue')))),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(Array.min(DateTime.Order)),
			Option.map(at => `No updates since ${inZone(at, 'minute')}`)
		),
		// Only a chosen train opens its day: the clock never picks one under the person.
		selected
	}
}
