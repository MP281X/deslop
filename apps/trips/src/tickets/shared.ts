import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import type {Flight} from '#flights/contract.ts'
import {isBooked} from '#flights/shared.ts'

// A code found on a ticket, with whatever text its page prints, which tells whose train it is.
export type TicketCode = typeof TicketCode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the native scanner answers with plain records
export const TicketCode = Schema.Struct({src: Schema.String, text: Schema.String})

// Whether a page prints the train's number whole: 9737 is not in 19737.
function names(code: TicketCode, flight: Flight) {
	const number: string = String.toUpperCase(flight.number)
	const words = pipe(code.text, String.toUpperCase, String.split(/[^\p{L}\p{N}]+/u))
	return String.isNonEmpty(number) && Array.contains(words, number)
}

export type ScannedTicket = {readonly codes: readonly TicketCode[]; readonly served: readonly Flight[]}

// The codes one ticket holds for one leg. A page that prints one train's number belongs to that train; the others are for the whole trip.
function legCodes(ticket: ScannedTicket, flight: Flight) {
	function only(code: TicketCode, leg: Flight) {
		return names(code, leg) && !Array.some(ticket.served, other => other.id !== leg.id && names(code, other))
	}
	if (ticket.served.length > 1 && Array.some(ticket.codes, code => Array.some(ticket.served, leg => only(code, leg)))) {
		return Array.filter(ticket.codes, code => only(code, flight))
	}
	return ticket.codes
}

// The codes a leg is boarded with: those of the first of its tickets holding any for it, in the order it prints them.
export function boardingCodes(tickets: readonly ScannedTicket[], flight: Flight) {
	return pipe(
		tickets,
		Array.map(ticket => legCodes(ticket, flight)),
		Array.findFirst(codes => isBooked(flight.reservation) && Array.isReadonlyArrayNonEmpty(codes)),
		Option.match({onNone: Array.empty<string>, onSome: Array.map(Struct.get('src'))})
	)
}
