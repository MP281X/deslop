import {Array, DateTime, HashMap, HashSet, Number, Option, String, Struct, pipe} from 'effect'

import {inZone, spanOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'

import {legOf} from './shared.ts'
import type {Leg, LegState, UpdateOptions} from './shared.ts'

import {comingOf, flightIndex, journeyOf, openedDay, pastOf} from '#connections/shared.ts'
import {MODE_GLYPHS} from '#day/shared.ts'
import type {DocumentId, Flight, FlightDocument, FlightId, FlightList} from '#flights/contract.ts'
import {arrivalOf, cityOf, daysBetween, departureOf, titleOf} from '#flights/shared.ts'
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
	// Its name where tickets sit side by side, such as a switch between them: its train on a day of several, `FR 9611`, else its kind.
	readonly short: string
	readonly symbol: SymbolName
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

// The trip the app opens on: the first with a leg still to arrive, else the last one travelled.
export function nextDayOf(flights: Itinerary) {
	return pipe(
		flights.upcoming,
		Array.findFirst(day => Array.some(day.legs, leg => !leg.past)),
		Option.orElse(() => Array.head(flights.upcoming)),
		Option.orElse(() => Array.head(flights.past))
	)
}
