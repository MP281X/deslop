import {Array, Equal, HashSet, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import type {Flight, Traveller} from '#flights/contract.ts'
import {ridersOf, wordsOf} from '#flights/shared.ts'

// A code found on a ticket, with whatever text its page prints, which tells whose it is.
export type TicketCode = typeof TicketCode.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the native scanner answers with plain records
export const TicketCode = Schema.Struct({src: Schema.String, text: Schema.String})

// One code as it is scanned at the gate: its traveller, or none when one code covers everyone on the ticket.
export type BoardingCode = {readonly src: string; readonly traveller: Option.Option<Traveller>}

// Whether a page prints the train's number whole: 9737 is not in 19737.
function names(code: TicketCode, flight: Flight) {
	const number: string = String.toUpperCase(flight.number)
	return String.isNonEmpty(number) && Array.contains(wordsOf(code.text), number)
}

function nameOf(traveller: Traveller) {
	return pipe(traveller.name, Option.match({onNone: Array.empty<string>, onSome: wordsOf}), HashSet.fromIterable)
}

// One place a page may name someone, by the words it takes.
type Mention = {readonly at: number; readonly end: number; readonly seat: boolean; readonly traveller: Traveller}

// Who these mentions name, and whether they stand in one order throughout: a buyer printed above the travellers, or two people whose names share their words, leaves it untold.
function orderOf(mentions: readonly Mention[]) {
	const turns = Array.dedupeAdjacentWith(mentions, (one, other) => one.traveller === other.traveller)
	const people = pipe(
		turns,
		Array.map(Struct.get('traveller')),
		Array.dedupeWith((one, other) => one === other)
	)
	return {
		clear:
			Array.dedupe(Array.map(turns, Struct.get('at'))).length === turns.length &&
			Number.remainder(turns.length, people.length) === 0 &&
			Array.every(turns, (turn, index) => turn.traveller === people[index % people.length]),
		people
	}
}

type Owned = {readonly code: TicketCode; readonly owner: Option.Option<Traveller>}

// Whose each of a page's codes is, when it names as many people as it holds codes and prints them, and their seats, in one order; else nobody's. `gone` are those who no longer travel on this leg, whose codes must never stand in for another's: a page that may name one of them holds none to show, since the ticket itself still opens.
function ownedOn(
	codes: readonly TicketCode[],
	here: readonly Traveller[],
	gone: readonly Traveller[],
	options: {readonly mixed: boolean; readonly namesOnly: boolean}
) {
	// Without its times, whose minutes would read as seats.
	const words = wordsOf(String.replaceAll(codes[0]?.text ?? '', /\d{1,2}:\d{2}/gu, ' '))
	// Every place the page may name one of them. A name's own words stand side by side, in either order, so two people of one family are never taken for each other.
	function named(people: readonly Traveller[]) {
		return Array.flatMap(people, traveller => {
			const name = nameOf(traveller)
			const size = HashSet.size(name)
			return pipe(
				words,
				Array.map((_, at) => ({at, end: at + size, seat: false, traveller}) satisfies Mention),
				Array.filter(
					spot =>
						size > 0 &&
						pipe(words, Array.drop(spot.at), Array.take(size), HashSet.fromIterable, run => HashSet.isSubset(name, run))
				)
			)
		})
	}
	const printed = named(here)
	const unknown = Array.isReadonlyArrayNonEmpty(words) && Array.isReadonlyArrayEmpty(printed)
	if (Array.isReadonlyArrayNonEmpty(named(gone)) || (options.namesOnly && (unknown || options.mixed))) return []
	const order = orderOf(Array.sortWith(printed, Struct.get('at'), Order.Number))
	// Names alone say who stands where. A seat never does, since another coach or a platform has its number too, but one printed out of their turn says the codes may be as well: each stands next after its own name, or all of them once more in the order of the names.
	const [, loose] = pipe(
		here,
		Array.flatMap(traveller =>
			pipe(
				words,
				Array.map((_, at) => ({at, end: Number.increment(at), seat: true, traveller}) satisfies Mention),
				Array.filter(spot => Option.exists(traveller.seat, seat => String.toUpperCase(seat) === words[spot.at]))
			)
		),
		Array.appendAll(printed),
		Array.sortWith(Struct.get('at'), Order.Number),
		Array.mapAccum(Option.none<Traveller>(), (holder, spot) => {
			if (!spot.seat) return [Option.some(spot.traveller), Option.none()]
			return [
				Option.none(),
				Option.liftPredicate(spot.traveller, one => !Option.exists(holder, owner => owner === one))
			]
		})
	)
	const seats = Array.getSomes(loose)
	const told =
		!options.mixed &&
		order.clear &&
		order.people.length === codes.length &&
		(Array.isReadonlyArrayEmpty(seats) || seats.length === order.people.length) &&
		Array.every(seats, (traveller, index) => traveller === order.people[index]) &&
		// One name inside another tells neither apart.
		!Array.some(printed, one =>
			Array.some(printed, other => one.traveller !== other.traveller && other.at <= one.at && one.end <= other.end)
		)
	return Array.map(
		codes,
		(code, index) =>
			({
				code,
				owner: pipe(
					order.people,
					Array.get(index),
					Option.filter(() => told)
				)
			}) satisfies Owned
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

// Every traveller's own code for a leg, side by side, in the order they sit. Only what the ticket prints beside a code says whose it is; a code nobody can be told for stands without a name. A count that matches neither the travellers nor one shared code is never guessed at: the ticket itself opens instead. `board` tells who left this leg for another, whose old ticket may still be here.
export function boardingCodes(
	tickets: readonly {readonly codes: readonly TicketCode[]; readonly served: readonly Flight[]}[],
	flight: Flight,
	board: readonly Flight[]
): readonly BoardingCode[] {
	const booked = ridersOf(flight)
	const cancelled = Array.filter(flight.travellers, traveller => traveller.status === 'cancelled')
	const riders = HashSet.fromIterable(Array.map([...booked, ...cancelled], nameOf))
	// Someone booked without a name counts too: their old page names nobody.
	const elsewhere = pipe(
		board,
		Array.flatMap(Struct.get('travellers')),
		Array.filter(traveller => !HashSet.has(riders, nameOf(traveller)))
	)
	const gone = Array.dedupeWith([...cancelled, ...elsewhere], (one, other) => Equal.equals(nameOf(one), nameOf(other)))
	// With someone gone, a page that names nobody riding may be theirs under another spelling. One booked without a name has none to print, so their page may stay silent until someone cancels.
	const nameless = Array.some(booked, traveller => HashSet.size(nameOf(traveller)) === 0)
	// Beside someone without a name, the one name a page prints may be who paid for theirs.
	const mixed = flight.travellers.length > 1 && HashSet.some(riders, name => HashSet.size(name) === 0)
	const namesOnly = Array.isReadonlyArrayNonEmpty(cancelled) || (Array.isReadonlyArrayNonEmpty(elsewhere) && !nameless)
	const own = Array.map(tickets, ticket =>
		pipe(
			legCodes(ticket.codes, flight, ticket.served, flight.travellers.length),
			Array.groupBy(Struct.get('text')),
			Record.values,
			Array.flatMap(page => ownedOn(page, booked, gone, {mixed, namesOnly}))
		)
	)
	const all = Array.flatten(own)
	// Every traveller named beside a code of their own leaves nothing to work out from counts.
	const named = Array.flatMap(booked, traveller =>
		Option.toArray(Array.findFirst(all, entry => Option.exists(entry.owner, owner => owner === traveller)))
	)
	const complete = Array.isReadonlyArrayNonEmpty(named) && named.length === booked.length
	// Once someone left, one of several codes may still be theirs, and a count cannot tell which.
	if (!complete && all.length > 1 && Array.isReadonlyArrayNonEmpty(cancelled)) return []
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
