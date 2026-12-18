import {Array, Option, Order, Schema, String, Struct} from 'effect'

import {noneOf} from '@deslop/components/format'
import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'

import type {TripsScreen} from '#app'

import type {DocumentId} from '#flights/contract.ts'
import type {Leg, TripDay, TripDocument} from '#itinerary/screen.ts'

// What a changed value says to VoiceOver on the iPhone; the web says `· changed` beside its highlight.
export function changedTo(value: string) {
	return `Changed to ${value}`
}

export function ticketOf(documents: readonly TripDocument[], chosen: Option.Option<DocumentId>) {
	if (documents.length === 1) return Array.head(documents)
	return Array.findFirst(documents, doc => Option.contains(chosen, doc.id))
}

export function boardingOrder(day: TripDay) {
	if (day.past) return day.legs
	return Array.sortWith(day.legs, leg => leg.id !== day.active, Order.Boolean)
}

export function cardOf(leg: Leg) {
	return {
		route: `${leg.fromShort} → ${leg.toShort}`,
		seat: Option.map(leg.seat, seat => `Seat ${seat}`),
		warning: Option.filter(leg.onward, Struct.get('tight'))
	}
}

// Whether a ticket opens here: kept on this device, or the server answers.
export function ticketNote(screen: TripsScreen, doc: TripDocument) {
	if (doc.saved) return Option.some('Saved offline')
	return Option.liftPredicate('Unavailable offline', () => screen.local)
}

// What Trips says with no trip yet, and in a ticket's place when none is chosen or it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	chooseTicket: 'Choose a ticket',
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.'
} as const

// The trips the iPhone's section menu shows: upcoming or past, as the web's segments name them.
export type TripsTab = typeof TripsTab.Type
export const TripsTab = Schema.Literals(['upcoming', 'past'])

// Trips' sections, declared once: the web's sidebar, the iPhone's section menu and the G jumps read them.
export const SECTIONS = sections([
	{id: 'upcoming', key: 'u', label: 'Upcoming', symbol: 'calendar'},
	{id: 'past', key: 'p', label: 'Past', symbol: 'clock.arrow.circlepath'}
] as const satisfies readonly Section<TripsTab>[])

// What the search narrows the trips to: each travel day, kept whole, with a leg whose places or service hold the text, in the order given; every day while the search is empty.
export function matchingDays(days: readonly TripDay[], query: string) {
	const text = String.toLowerCase(String.trim(query))
	return Array.filter(days, day =>
		Array.some(day.legs, leg =>
			Array.some([leg.from, leg.to, leg.fromShort, leg.toShort, leg.number], field =>
				String.includes(String.toLowerCase(field), text)
			)
		)
	)
}
