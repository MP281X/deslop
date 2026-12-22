import {Array, HashSet, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import type {Flight, Traveller} from '#flights/contract.ts'
import {ridersOf} from '#flights/shared.ts'

// A code found on a ticket, with whatever text its page prints, which tells whose it is.
export type TicketCode = typeof TicketCode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the native scanner answers with plain records
export const TicketCode = Schema.Struct({src: Schema.String, text: Schema.String})

// One code as it is scanned at the gate: its traveller, or none when one code covers everyone on the ticket.
export type BoardingCode = {readonly src: string; readonly traveller: Option.Option<Traveller>}

function wordsOf(text: string) {
	return pipe(String.toUpperCase(text), String.split(/[^\p{L}\p{N}]+/u), Array.filter(String.isNonEmpty))
}

// Whether a page prints the train's number whole: 9737 is not in 19737.
function names(code: TicketCode, flight: Flight) {
	const number: string = String.toUpperCase(flight.number)
	return String.isNonEmpty(number) && Array.contains(wordsOf(code.text), number)
}

// Whose each of a page's codes is: the travellers the page names, in the order it prints them, when it holds a code for each; else nobody's, never a guess.
function ownersOn(codes: readonly TicketCode[], booked: readonly Traveller[]) {
	const words = wordsOf(codes[0]?.text ?? '')
	const named = pipe(
		booked,
		Array.flatMap(traveller => {
			const name = pipe(
				traveller.name,
				Option.match({onNone: Array.empty<string>, onSome: wordsOf}),
				HashSet.fromIterable
			)
			// Its own words side by side, in either order, so two people of one family are never taken for each other.
			return pipe(
				words,
				Array.findFirstIndex((_, index) =>
					pipe(
						words,
						Array.drop(index),
						Array.take(HashSet.size(name)),
						HashSet.fromIterable,
						run => HashSet.size(name) > 0 && HashSet.isSubset(name, run)
					)
				),
				Option.map(at => ({at, traveller})),
				Option.toArray
			)
		}),
		Array.sortWith(Struct.get('at'), Order.Number)
	)
	return Array.map(codes, (code, index) => ({
		code,
		owner: pipe(
			Array.get(named, index),
			Option.filter(() => named.length === codes.length),
			Option.map(Struct.get('traveller'))
		)
	}))
}

// Each code with its owner, page by page.
function owned(codes: readonly TicketCode[], travellers: readonly Traveller[]) {
	return pipe(
		codes,
		Array.groupBy(Struct.get('text')),
		Record.values,
		Array.flatMap(page => ownersOn(page, travellers))
	)
}

// The codes one ticket holds for one leg. A page that prints a train's number belongs to that train; a ticket that tells its trains apart nowhere holds each traveller's one code for the whole trip.
function legCodes(found: readonly TicketCode[], flight: Flight, served: readonly Flight[], seats: number) {
	const others = Array.filter(served, other => other.id !== flight.id)
	function only(code: TicketCode, leg: Flight) {
		return names(code, leg) && !Array.some(served, other => other.id !== leg.id && names(code, other))
	}
	if (Array.isReadonlyArrayEmpty(others)) return found
	if (Array.some(found, code => Array.some(served, leg => only(code, leg)))) {
		return Array.filter(found, code => only(code, flight))
	}
	return found.length <= Number.max(1, seats) ? found : []
}

// Every traveller's own code for a leg, side by side, in the order they sit. Only what the ticket prints beside a code says whose it is; a code nobody can be told for stands without a name. A count that matches neither the travellers nor one shared code is never guessed at: the ticket itself opens instead.
export function boardingCodes(
	tickets: readonly {readonly codes: readonly TicketCode[]; readonly served: readonly Flight[]}[],
	flight: Flight
): readonly BoardingCode[] {
	const booked = ridersOf(flight)
	const cancelled = HashSet.fromIterable(Array.filter(flight.travellers, traveller => traveller.status === 'cancelled'))
	// A code whose page names a traveller who cancelled is nobody's any more, so it never stands in for another's.
	const own = Array.map(tickets, ticket =>
		pipe(
			owned(legCodes(ticket.codes, flight, ticket.served, flight.travellers.length), flight.travellers),
			Array.filter(entry => !Option.exists(entry.owner, owner => HashSet.has(cancelled, owner))),
			Array.map(Struct.get('code'))
		)
	)
	// Every traveller named beside a code of their own leaves nothing to work out from counts.
	const named = pipe(
		own,
		Array.flatMap(codes => owned(codes, booked)),
		Array.filter(entry => Option.isSome(entry.owner)),
		Array.dedupeWith((one, other) => Option.getOrUndefined(one.owner) === Option.getOrUndefined(other.owner))
	)
	const complete = Array.isReadonlyArrayNonEmpty(named) && named.length === booked.length
	// Once someone cancelled, one of several codes may still be theirs, and a count cannot tell which.
	if (!complete && HashSet.size(cancelled) > 0 && Array.flatten(own).length > 1) return []
	// One ticket for everyone, else a ticket each, put together.
	const found = pipe(
		own,
		Array.findFirst(codes => Array.isReadonlyArrayNonEmpty(codes) && codes.length === booked.length),
		Option.orElse(() => Option.liftPredicate(Array.flatten(own), codes => codes.length === booked.length)),
		Option.orElse(() => Array.findFirst(own, codes => codes.length === 1)),
		Option.getOrElse(Array.empty<TicketCode>)
	)
	if (!complete && found.length === 1 && booked.length !== 1) {
		return Array.map(found, code => ({src: code.src, traveller: Option.none()}))
	}
	const told = complete ? named : owned(found, booked)
	const owners = Array.getSomes(Array.map(told, Struct.get('owner')))
	// The last code goes to the last traveller, and one traveller named twice names nobody.
	const known = HashSet.fromIterable(owners)
	const rest = Array.filter(booked, traveller => !HashSet.has(known, traveller))
	const clear = HashSet.size(known) === owners.length
	return pipe(
		told,
		Array.map(entry => ({
			src: entry.code.src,
			traveller: pipe(
				entry.owner,
				Option.orElse(() => Option.filter(Array.head(rest), () => rest.length === 1)),
				Option.filter(() => clear)
			)
		})),
		Array.sortWith(
			entry =>
				pipe(
					entry.traveller,
					Option.flatMap(owner => Array.findFirstIndex(booked, one => one === owner)),
					Option.getOrElse(() => told.length)
				),
			Order.Number
		)
	)
}
