import {Array, Option, Order, Schema, String, Struct, pipe} from 'effect'

import type {Ride} from '#rides/contract.ts'
import {cancelledOf, isBooked} from '#rides/shared.ts'

// A code found on a ticket, with whatever text its page prints, which tells whose train it is.
export type TicketCode = typeof TicketCode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the native scanner answers with plain records
export const TicketCode = Schema.Struct({src: Schema.String, text: Schema.String})

// A service's number alone: BA0553, 0553 and 553 are one flight.
function bareNumber(text: string, designator: string) {
	const number = String.toUpperCase(text)
	const code = String.toUpperCase(designator)
	return String.replace(String.startsWith(number, code) ? String.slice(number, code.length) : number, /^0+/u, '')
}

// Whether a page prints the train's number whole, alone or with its category attached as RV3522: 9737 is not in 19737.
function names(code: TicketCode, ride: Ride) {
	const number = bareNumber(ride.number, ride.airlineCode)
	return (
		String.isNonEmpty(number) &&
		pipe(
			code.text,
			String.split(/[^\p{L}\p{N}]+/u),
			Array.some(word => bareNumber(word, ride.airlineCode) === number)
		)
	)
}

export type ScannedTicket = {readonly codes: readonly TicketCode[]; readonly served: readonly Ride[]}

// The codes one ticket holds for one leg. A page that prints one train's number belongs to that train; a train with no page of its own shows those that belong to no other.
function legCodes(ticket: ScannedTicket, ride: Ride) {
	function only(code: TicketCode, leg: Ride) {
		return names(code, leg) && !Array.some(ticket.served, other => other.id !== leg.id && names(code, other))
	}
	// One left alone on its ticket shows every code, those of its own pages first: a page without a number can be its second passenger's, or a deleted train's.
	if (ticket.served.length === 1) return Array.sortWith(ticket.codes, code => !only(code, ride), Order.Boolean)
	const own = Array.filter(ticket.codes, code => only(code, ride))
	return Array.isReadonlyArrayNonEmpty(own)
		? own
		: Array.filter(ticket.codes, code => !Array.some(ticket.served, leg => leg.id !== ride.id && only(code, leg)))
}

// The codes a leg is boarded with: those of the first of its tickets holding any for it, in the order it prints them.
export function boardingCodes(tickets: readonly ScannedTicket[], ride: Ride) {
	return pipe(
		tickets,
		Array.map(ticket => legCodes(ticket, ride)),
		Array.findFirst(codes => isBooked(ride.reservation) && Array.isReadonlyArrayNonEmpty(codes)),
		Option.match({onNone: Array.empty<string>, onSome: Array.map(Struct.get('src'))})
	)
}

// A tap can skip the document only for one possible code. A numbered page wins over an unlabelled one.
export function activityCodes(tickets: readonly ScannedTicket[], ride: Ride) {
	if (cancelledOf(ride)) return []
	const possible = Array.flatMap(tickets, ticket => legCodes(ticket, ride))
	const named = Array.filter(possible, code => names(code, ride))
	const choices = Array.isReadonlyArrayNonEmpty(named) ? named : possible
	return choices.length === 1 ? Array.map(choices, Struct.get('src')) : []
}
