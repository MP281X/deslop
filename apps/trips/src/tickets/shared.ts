import {Array, Equal, HashSet, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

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

function nameOf(traveller: Traveller) {
	return pipe(traveller.name, Option.match({onNone: Array.empty<string>, onSome: wordsOf}), HashSet.fromIterable)
}

// The travellers a page names, in the order it prints them. A name's own words stand side by side, in either order, so two people of one family are never taken for each other.
function namedOn(text: string, people: readonly Traveller[]) {
	const words = wordsOf(text)
	return pipe(
		people,
		Array.flatMap(traveller => {
			const name = nameOf(traveller)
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
		Array.sortWith(Struct.get('at'), Order.Number),
		Array.map(Struct.get('traveller'))
	)
}

type Owned = {readonly code: TicketCode; readonly owner: Option.Option<Traveller>; readonly sure: boolean}

// Whose each of a page's codes is, when it names as many people as it holds codes; else nobody's, never a guess. `gone` are those who no longer travel on this leg: their codes are nobody's any more, so they never stand in for another's, and a page that also names one of them is not sure.
function ownedOn(codes: readonly TicketCode[], here: readonly Traveller[], gone: readonly Traveller[]) {
	const text = codes[0]?.text ?? ''
	const booked = namedOn(text, here)
	const everyone = namedOn(text, [...here, ...gone])
	const sure = booked.length === everyone.length
	function told(owners: readonly Traveller[], options: {readonly known: boolean}) {
		return Array.map(
			codes,
			(code, index) => ({code, owner: Array.get(owners, index), sure: options.known}) satisfies Owned
		)
	}
	if (everyone.length === codes.length) {
		return Array.filter(
			told(everyone, {known: Array.isReadonlyArrayEmpty(namedOn(text, gone))}),
			entry => !Option.exists(entry.owner, owner => Array.contains(gone, owner))
		)
	}
	if (booked.length === codes.length) {
		return Array.some(everyone, traveller => traveller.status === 'cancelled') ? [] : told(booked, {known: sure})
	}
	return sure ? told([], {known: true}) : []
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

// Every traveller's own code for a leg, side by side, in the order they sit. Only what the ticket prints beside a code says whose it is; a code nobody can be told for stands without a name. A count that matches neither the travellers nor one shared code is never guessed at: the ticket itself opens instead. `board` tells who left this leg for another, whose old ticket may still be here.
export function boardingCodes(
	tickets: readonly {readonly codes: readonly TicketCode[]; readonly served: readonly Flight[]}[],
	flight: Flight,
	board: readonly Flight[]
): readonly BoardingCode[] {
	const booked = ridersOf(flight)
	const cancelled = Array.filter(flight.travellers, traveller => traveller.status === 'cancelled')
	// One person's name may be printed longer on another ticket, which makes nobody a stranger; nor is anyone one beside a rider booked without a name.
	const here = [
		...Array.map(booked, nameOf),
		...pipe(
			cancelled,
			Array.map(nameOf),
			Array.filter(name => HashSet.size(name) > 0)
		)
	]
	const elsewhere = pipe(
		board,
		Array.flatMap(Struct.get('travellers')),
		Array.filter(traveller => {
			const name = nameOf(traveller)
			return !Array.some(here, one => HashSet.isSubset(one, name) || HashSet.isSubset(name, one))
		})
	)
	// Cancelled and booked again, they still travel.
	const gone = pipe(
		cancelled,
		Array.filter(traveller => !Array.some(booked, rider => Equal.equals(nameOf(rider), nameOf(traveller)))),
		Array.appendAll(elsewhere),
		Array.dedupeWith((one, other) => Equal.equals(nameOf(one), nameOf(other)))
	)
	const own = Array.map(tickets, ticket =>
		pipe(
			legCodes(ticket.codes, flight, ticket.served, flight.travellers.length),
			Array.groupBy(Struct.get('text')),
			Record.values,
			Array.flatMap(page => ownedOn(page, booked, gone))
		)
	)
	const all = Array.flatten(own)
	// Every traveller named beside a code of their own leaves nothing to work out from counts.
	const named = Array.flatMap(booked, traveller => {
		const theirs = Array.filter(all, entry => Option.exists(entry.owner, owner => owner === traveller))
		return pipe(
			theirs,
			Array.findFirst(Struct.get('sure')),
			Option.orElse(() => Option.filter(Array.head(theirs), () => theirs.length === 1)),
			Option.toArray
		)
	})
	const complete = Array.isReadonlyArrayNonEmpty(named) && named.length === booked.length
	// Once someone left, one of several codes may still be theirs, and a count cannot tell which.
	if (
		!complete &&
		all.length > 1 &&
		(Array.isReadonlyArrayNonEmpty(cancelled) || !Array.every(all, Struct.get('sure')))
	) {
		return []
	}
	// One ticket for everyone, else a ticket each, put together.
	const found = pipe(
		own,
		Array.findFirst(codes => Array.isReadonlyArrayNonEmpty(codes) && codes.length === booked.length),
		Option.orElse(() => Option.liftPredicate(all, codes => codes.length === booked.length)),
		Option.orElse(() => Array.findFirst(own, codes => codes.length === 1)),
		Option.getOrElse(Array.empty<Owned>)
	)
	// One code for several travellers covers them all, unless its page says whose it is.
	if (!complete && found.length === 1 && booked.length !== 1) {
		return Array.map(found, entry => ({src: entry.code.src, traveller: entry.owner}))
	}
	const told = complete ? named : found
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
