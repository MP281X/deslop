import {Array, Equal, HashSet, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import {tripNumberOf} from '#flights/contract.ts'
import type {Flight, Traveller} from '#flights/contract.ts'
import {placeOf, ridersOf, wordsOf} from '#flights/shared.ts'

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

// One place a page may print something of someone's, by the words it takes.
type Spot = {readonly at: number; readonly end: number; readonly traveller: Traveller}

// Whether two spots share a word.
function meets(one: Omit<Spot, 'traveller'>, other: Omit<Spot, 'traveller'>) {
	return one.at < other.end && other.at < one.end
}

// A seat and a ticket number as every page is read for them, without the zeros or the dash one print adds and another drops.
function seatOf(traveller: Traveller, mode: Flight['mode']) {
	return pipe(
		placeOf(traveller, mode).seat,
		Option.map(seat => tripNumberOf(pipe(seat, wordsOf, Array.join('')))),
		Option.filter(String.isNonEmpty)
	)
}

function ticketOf(traveller: Traveller) {
	return pipe(
		traveller.ticket,
		Option.map(ticket => tripNumberOf(String.replaceAll(ticket, /\D/gu, ''))),
		Option.filter(String.isNonEmpty)
	)
}

type Owned = {readonly code: TicketCode; readonly owner: Option.Option<Traveller>}

// Whose each of a page's codes is, told only by the plainest page: as many names as codes, each printed once and followed by nobody else's seat or ticket number; else nobody's. `gone` are those who no longer travel on this leg, whose codes must never stand in for another's: a page that may name one of them holds none to show, since the ticket itself still opens.
function ownedOn(
	codes: readonly TicketCode[],
	here: readonly Traveller[],
	gone: readonly Traveller[],
	options: {
		readonly goneLabels: readonly string[]
		readonly mixed: boolean
		readonly mode: Flight['mode']
		readonly namesOnly: boolean
	}
) {
	// Without its times, whose minutes would read as seats.
	const words = pipe(codes[0]?.text ?? '', String.replaceAll(/\d{1,2}:\d{2}/gu, ' '), wordsOf)
	// Every place the page may name one of them. A name's own words stand side by side, in either order, so two people of one family are never taken for each other.
	function named(people: readonly Traveller[]) {
		return pipe(
			people,
			Array.flatMap(traveller => {
				const name = nameOf(traveller)
				const size = HashSet.size(name)
				return pipe(
					words,
					Array.map((_, at) => ({at, end: at + size, traveller}) satisfies Spot),
					Array.filter(
						spot =>
							size > 0 &&
							pipe(words, Array.drop(spot.at), Array.take(size), HashSet.fromIterable, run =>
								HashSet.isSubset(name, run)
							)
					)
				)
			}),
			Array.sortWith(Struct.get('at'), Order.Number)
		)
	}
	const printed = named(here)
	const unknown = Array.isReadonlyArrayNonEmpty(words) && Array.isReadonlyArrayEmpty(printed)
	if (Array.isReadonlyArrayNonEmpty(named(gone)) || (options.namesOnly && (unknown || options.mixed))) return []
	// One printed name reads twice where a family name stands on both its sides; the one name of a page may also be printed again.
	const turns = Array.dedupeAdjacentWith(
		printed,
		(one, other) => one.traveller === other.traveller && (codes.length === 1 || meets(one, other))
	)
	// Every one to four words in a row as one, since a ticket number may be printed in parts.
	const runs = Array.flatMap(words, (_, at) =>
		Array.map([1, 2, 3, 4], count => ({
			at,
			end: at + count,
			text: pipe(words, Array.drop(at), Array.take(count), Array.join(''))
		}))
	)
	function spotsOf(label: string) {
		return pipe(
			runs,
			// A ticket number may leave out its airline's three digits.
			Array.filter(
				run => tripNumberOf(run.text) === label || (run.text.length >= 8 && String.endsWith(label, run.text))
			),
			Array.dedupeAdjacentWith(meets)
		)
	}
	if (Array.some(options.goneLabels, label => Array.isReadonlyArrayNonEmpty(spotsOf(label)))) return []
	const labels = Array.flatMap(here, traveller =>
		Array.map(Array.getSomes([seatOf(traveller, options.mode), ticketOf(traveller)]), label => ({
			spots: spotsOf(label),
			traveller
		}))
	)
	// Somebody booked without a name is told from whoever left by the seat their own page prints.
	if (
		unknown &&
		Array.isReadonlyArrayNonEmpty(gone) &&
		Array.isReadonlyArrayNonEmpty(labels) &&
		Array.every(labels, label => Array.isReadonlyArrayEmpty(label.spots))
	) {
		return []
	}
	const lone = Option.filter(Array.head(turns), () => codes.length === 1)
	const told =
		!options.mixed &&
		turns.length === codes.length &&
		Array.dedupeWith(turns, (one, other) => one.traveller === other.traveller).length === turns.length &&
		// One name inside another tells neither apart.
		!Array.some(printed, one =>
			Array.some(printed, other => one.traveller !== other.traveller && other.at <= one.at && one.end <= other.end)
		) &&
		Array.every(
			labels,
			label =>
				(codes.length === 1 || label.spots.length <= 1) &&
				Array.every(label.spots, spot =>
					pipe(
						turns,
						Array.findLast(turn => turn.at <= spot.at),
						Option.orElse(() => lone),
						Option.exists(turn => turn.traveller === label.traveller)
					)
				)
		)
	return Array.map(
		codes,
		(code, index) =>
			({
				code,
				owner: pipe(
					turns,
					Array.get(index),
					Option.map(Struct.get('traveller')),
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
	// What only those gone have on a ticket: whose page prints one of these is theirs. A seat on another train says nothing here.
	const goneLabels = pipe(
		[
			...Array.map(cancelled, traveller => seatOf(traveller, flight.mode)),
			...Array.map([...cancelled, ...elsewhere], ticketOf)
		],
		Array.getSomes,
		Array.dedupe,
		Array.difference(
			Array.getSomes([
				...Array.map(booked, traveller => seatOf(traveller, flight.mode)),
				...Array.map(booked, ticketOf)
			])
		)
	)
	const own = Array.map(tickets, ticket =>
		pipe(
			legCodes(ticket.codes, flight, ticket.served, flight.travellers.length),
			Array.groupBy(Struct.get('text')),
			Record.values,
			Array.flatMap(page => ownedOn(page, booked, gone, {goneLabels, mixed, mode: flight.mode, namesOnly}))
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
	const [only] = booked
	// Only its own page names a code: one left over is nobody's in particular, unless one traveller is all there is. A traveller's second code adds nothing beside the first.
	const told = pipe(
		complete ? named : found,
		Array.map(entry => ({
			src: entry.code.src,
			traveller: Option.orElse(entry.owner, () =>
				Option.filter(Option.fromUndefinedOr(only), () => booked.length === 1)
			)
		})),
		Array.dedupeWith(
			(one, other) =>
				Option.isSome(one.traveller) && Option.getOrUndefined(other.traveller) === Option.getOrUndefined(one.traveller)
		)
	)
	return Array.sortWith(
		told,
		entry =>
			pipe(
				entry.traveller,
				Option.flatMap(owner => Array.findFirstIndex(booked, one => one === owner)),
				Option.getOrElse(() => told.length)
			),
		Order.Number
	)
}
