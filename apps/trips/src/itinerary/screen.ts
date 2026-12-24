import {Array, DateTime, Filter, HashSet, Number, Option, Order, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'

import {legOf} from './shared.ts'
import type {UpdateOptions} from './shared.ts'

import {journeyOf, journeysOf, pastOf} from '#connections/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {DocumentId, Ride, RideDocument, RideId, RideList} from '#rides/contract.ts'
import {afterArrival, airborneReportExpired, byDeparture, titleOf} from '#rides/shared.ts'

const DOCUMENT_KINDS = {
	'application/pdf': {label: 'Ticket PDF', symbol: 'doc.text'},
	'application/vnd.apple.pkpass': {label: 'Wallet pass', symbol: 'ticket'},
	'image/jpeg': {label: 'Ticket image', symbol: 'photo'}
} as const

export type TripDay = ReturnType<typeof daySection>
export type TripDocument = {
	readonly id: DocumentId
	readonly label: string
	readonly mime: RideDocument['mime']
	// The leg it was shared for, so a day of several legs opens each one's own.
	readonly rideId: RideId
	readonly saved: boolean
	readonly symbol: SymbolName
}

// One travel day (trip): the leg it is at and all legs in order.
function daySection(day: Journey, now: DateTime.Utc, options: UpdateOptions & {readonly coming: boolean}) {
	const legs = Array.map(day, (_ride, index) => legOf(day, index, now, options))
	const activeRide = day[legIndexOf(day, now)] ?? Array.headNonEmpty(day)
	return {
		active: activeRide.id,
		coming: options.coming,
		id: Array.headNonEmpty(day).id,
		journey: day,
		legs,
		// Last heard of in the air long ago, so nobody knows more: it leads only when nothing else can.
		lost: airborneReportExpired(activeRide, now)
	}
}

// A file can be linked to more than one leg. Only a link to this leg makes it a choice; on a day of several legs each names its train.
function legDocuments(
	documents: readonly RideDocument[],
	ride: Ride,
	saved: readonly DocumentId[],
	options: {readonly named: boolean}
) {
	const tickets = Array.filter(documents, doc => doc.rideId === ride.id)
	if (Array.isReadonlyArrayEmpty(tickets)) return []
	const kept = HashSet.fromIterable(saved)
	const pass = ride.mode === 'flight' && ride.reservation.boardingPass
	const prefix = options.named ? `${titleOf(ride)} · ` : ''
	return Array.map(tickets, (doc, index) => {
		const meta = DOCUMENT_KINDS[doc.mime]
		const label = pass && doc.mime !== 'application/vnd.apple.pkpass' ? 'Boarding pass' : meta.label
		const kind = tickets.length === 1 ? label : `${meta.label} ${Number.increment(index)}`
		return {
			id: doc.id,
			label: `${prefix}${kind}`,
			mime: doc.mime,
			rideId: ride.id,
			saved: HashSet.has(kept, doc.id),
			symbol: meta.symbol
		} satisfies TripDocument
	})
}

// Every ticket of a travel day, its legs in order; on a day of several with tickets each names its train.
export function dayDocuments(day: TripDay, documents: readonly RideDocument[], saved: readonly DocumentId[]) {
	const shared = HashSet.fromIterable(Array.map(documents, Struct.get('rideId')))
	const named = Array.countBy(day.journey, ride => HashSet.has(shared, ride.id)) > 1
	return Array.flatMap(day.journey, ride => legDocuments(documents, ride, saved, {named}))
}

const BY_DAY = Order.mapInput(byDeparture, (day: TripDay) => Array.headNonEmpty(day.journey))

export type Itinerary = ReturnType<typeof itinerary>

// Every travel day whole, in the order it is travelled.
export function itinerary(
	rides: RideList,
	now: DateTime.Utc,
	options: UpdateOptions & {readonly target?: Option.Option<RideId>} = {}
) {
	const upcoming = pipe(
		journeysOf(rides),
		Array.filter(day => Array.some(day, ride => !afterArrival(ride, now))),
		Array.map(day => daySection(day, now, {...options, coming: true}))
	)
	const past = Array.map(pastOf(rides, now), day => daySection(day, now, {...options, coming: false}))
	const [current, lost] = Array.partition(
		upcoming,
		Filter.fromPredicate(day => !day.lost)
	)
	const listed = Array.sort([...past, ...upcoming], BY_DAY)
	const selected = pipe(
		options.target ?? Option.none<RideId>(),
		Option.flatMap(id => journeyOf(rides, id)),
		Option.map(journey =>
			pipe(
				listed,
				Array.findFirst(day => day.id === Array.headNonEmpty(journey).id),
				Option.getOrElse(() => daySection(journey, now, {...options, coming: false}))
			)
		)
	)
	// A link can name a trip too old to be listed; it goes before the rest.
	const old = Option.filter(selected, day => !Array.contains(listed, day))
	// A flight nobody knows more of stands with the coming ones only until another trip comes or was travelled since.
	const [adrift, gone] = Array.partition(
		lost,
		Filter.fromPredicate(
			day => Array.isReadonlyArrayEmpty(current) && !Array.some(past, other => Order.isGreaterThan(BY_DAY)(other, day))
		)
	)
	return {
		// The days to come, soonest first, and the ones travelled, newest first.
		ahead: [...adrift, ...current],
		behind: pipe(Array.sort([...past, ...gone], BY_DAY), Array.reverse, Array.appendAll(Option.toArray(old))),
		days: [...Option.toArray(old), ...listed],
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

// Whether a ride stands with the trips travelled.
export function travelled(board: Itinerary, id: RideId) {
	return Array.some(board.behind, day => Array.some(day.legs, leg => leg.id === id))
}

// The ride of the next trip that stands large. One that will not run gives way to a ride that does and leaves before it would have arrived, taken in its place. With none to come, one last heard of in the air stands there, else the last one travelled.
export function nextRide(board: Itinerary) {
	return pipe(
		Option.filter(board.next, Struct.get('coming')),
		Option.orElse(() => Array.last(board.ahead)),
		Option.orElse(() => board.next),
		Option.flatMap(trip => {
			const leg = Array.findFirst(trip.legs, found => found.id === trip.active)
			return pipe(
				leg,
				Option.filter(found => found.state.state === 'error' && !found.boards),
				Option.flatMap(failed =>
					pipe(
						board.days,
						Array.filter(day => day.coming && !day.lost),
						Array.flatMap(Struct.get('legs')),
						Array.findFirst(
							other =>
								!other.past && other.state.state !== 'error' && DateTime.isLessThan(other.departsAt, failed.arrivesAt)
						)
					)
				),
				Option.orElse(() => leg),
				Option.map(Struct.get('id'))
			)
		})
	)
}
