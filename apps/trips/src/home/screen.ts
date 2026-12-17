import {Array, Option, Order, Struct} from 'effect'

import {Control} from '@deslop/components/model'

import type {TripsScreen} from '#app'

import type {DocumentId} from '#flights/contract.ts'
import type {Leg, TripDay, TripDocument} from '#itinerary/screen.ts'

// What a changed value says to VoiceOver and, on the web, beside its highlight.
export function changedTo(value: string) {
	return `Changed to ${value}`
}

export function stopsLabel(count: number) {
	return `${count} ${count === 1 ? 'stop' : 'stops'}`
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

export function detailAction(screen: TripsScreen) {
	return Control.cases.Command.make({
		id: 'details',
		label: screen.details ? 'Show ticket' : 'Trip details',
		symbol: Option.some(screen.details ? 'ticket' : 'info.circle')
	})
}

// Whether a ticket opens here: kept on this device, or the server answers.
export function ticketNote(screen: TripsScreen, doc: TripDocument) {
	if (doc.saved) return Option.some('Saved offline')
	return Option.liftPredicate('Unavailable offline', () => screen.local)
}

export function ticketActions(screen: TripsScreen) {
	return Array.map(screen.tickets, doc =>
		Control.cases.Command.make({
			disabled: screen.local && !doc.saved,
			id: `ticket:${doc.id}`,
			label: Option.match(ticketNote(screen, doc), {onNone: () => doc.label, onSome: note => `${doc.label} · ${note}`}),
			symbol: Option.some(doc.symbol)
		})
	)
}
