import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import type {Ride} from '#rides/contract.ts'
import {isBooked} from '#rides/shared.ts'

// A code found on a ticket, with whatever text its page prints, which tells whose train it is.
export type TicketCode = typeof TicketCode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the native scanner answers with plain records
export const TicketCode = Schema.Struct({src: Schema.String, text: Schema.String})

// Whether a page prints the train's number whole, alone or with its category attached as RV3522: 9737 is not in 19737.
function names(code: TicketCode, ride: Ride) {
	const number: string = String.toUpperCase(ride.number)
	const words = pipe(code.text, String.toUpperCase, String.split(/[^\p{L}\p{N}]+/u))
	return (
		String.isNonEmpty(number) &&
		(Array.contains(words, number) || Array.contains(words, `${String.toUpperCase(ride.airlineCode)}${number}`))
	)
}

export type ScannedTicket = {readonly codes: readonly TicketCode[]; readonly served: readonly Ride[]}

// The codes one ticket holds for one leg. A page that prints one train's number belongs to that train; the others are for the whole trip.
function legCodes(ticket: ScannedTicket, ride: Ride) {
	function only(code: TicketCode, leg: Ride) {
		return names(code, leg) && !Array.some(ticket.served, other => other.id !== leg.id && names(code, other))
	}
	if (ticket.served.length > 1 && Array.some(ticket.codes, code => Array.some(ticket.served, leg => only(code, leg)))) {
		return Array.filter(ticket.codes, code => only(code, ride))
	}
	return ticket.codes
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
