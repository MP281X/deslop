import {Array, Option, Order, Struct} from 'effect'

import {noneOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'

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

// A ticket by its name and whether it opens offline, such as `Outbound · Saved offline`.
export function ticketLabel(screen: TripsScreen, doc: TripDocument) {
	return Option.match(ticketNote(screen, doc), {onNone: () => doc.label, onSome: note => `${doc.label} · ${note}`})
}

export function ticketActions(screen: TripsScreen) {
	return Array.map(screen.tickets, doc =>
		Control.cases.Command.make({
			disabled: screen.local && !doc.saved,
			id: `ticket:${doc.id}`,
			label: ticketLabel(screen, doc),
			symbol: Option.some(doc.symbol)
		})
	)
}

// What Trips says with no trip yet, and in a ticket's place when none is chosen or it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	chooseTicket: 'Choose a ticket',
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.'
} as const
