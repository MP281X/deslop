import {Array, Option, Order, Struct} from 'effect'

import {Control} from '@deslop/components/model'
import type {SFSymbol} from '@deslop/components/model'

import type {TripsScreen} from '#app'

import type {DocumentId, Mode} from '#flights/contract.ts'
import type {Leg, TripDay, TripDocument} from '#itinerary/screen.ts'

export const MODE_SYMBOLS = {bus: 'bus', flight: 'airplane', train: 'train.side.front.car'} satisfies Record<
	Mode,
	SFSymbol
>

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

export function ticketActions(screen: TripsScreen) {
	return Array.map(screen.tickets, doc => {
		const label = screen.local ? `${doc.label} · Unavailable offline` : doc.label
		return Control.cases.Command.make({
			disabled: screen.local && !doc.saved,
			id: `ticket:${doc.id}`,
			label: doc.saved ? `${doc.label} · Saved offline` : label,
			symbol: Option.some(doc.symbol)
		})
	})
}
