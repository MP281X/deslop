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

type Mention = {readonly at: number; readonly end: number; readonly gone: boolean; readonly traveller: Traveller}

function meets(one: Mention, other: Mention) {
	return one.at < other.end && other.at < one.end
}

// One person's places that share no word, taken in the order given.
function apart(spots: readonly Mention[]) {
	const [, kept] = Array.mapAccum(spots, Option.none<Mention>(), (last, spot) =>
		Option.exists(last, one => meets(one, spot)) ? [last, Option.none()] : [Option.some(spot), Option.some(spot)]
	)
	return Array.getSomes(kept)
}

// Whether a longer name takes this place's words, whichever way the page is read.
// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- inlined, it nests deeper than the callback limit
function takes(ways: readonly (readonly Mention[])[], spot: Mention) {
	return Array.every(ways, way => Array.some(way, taken => meets(spot, taken)))
}

// Who these mentions name, and whether they stand in one order throughout: a buyer printed above the travellers, or two people of one name, leaves it untold.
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

type Owned = {readonly code: TicketCode; readonly owner: Option.Option<Traveller>; readonly sure: boolean}

// Whose each of a page's codes is, when it names as many people as it holds codes, in one order; else nobody's, never a guess. `gone` are those who no longer travel on this leg: their codes are nobody's any more, so they never stand in for another's, and a page that also names one of them is not sure.
function ownedOn(codes: readonly TicketCode[], here: readonly Traveller[], gone: readonly Traveller[]) {
	const words = wordsOf(codes[0]?.text ?? '')
	// Every place the page names one of them. A name's own words stand side by side, in either order, so two people of one family are never taken for each other.
	function named(people: readonly Traveller[], options: {readonly gone: boolean}) {
		return Array.map(people, traveller => {
			const name = nameOf(traveller)
			const size = HashSet.size(name)
			const spots = pipe(
				words,
				Array.map((_, at) => ({at, end: at + size, gone: options.gone, traveller}) satisfies Mention),
				Array.filter(
					spot =>
						size > 0 &&
						pipe(words, Array.drop(spot.at), Array.take(size), HashSet.fromIterable, run => HashSet.isSubset(name, run))
				)
			)
			return {size, spots, ways: [apart(spots), apart(Array.reverse(spots))]}
		})
	}
	const people = [...named(here, {gone: false}), ...named(gone, {gone: true})]
	// Words that a longer name takes, such as Anna Rossi in Maria Anna Rossi, name nobody else. Neighbouring names can also join into a longer one that is not there, so it takes only the words it holds whether the page is read from its start or its end.
	const mentions = pipe(
		people,
		Array.flatMap(person => {
			const longer = Array.filter(people, other => other.size > person.size)
			return Array.filter(person.spots, spot => !Array.some(longer, other => takes(other.ways, spot)))
		}),
		Array.sortWith(Struct.get('at'), Order.Number)
	)
	const everyone = orderOf(mentions)
	const booked = orderOf(Array.filter(mentions, mention => !mention.gone))
	const left = booked.people.length < everyone.people.length
	function told(owners: readonly Traveller[]) {
		return Array.map(codes, (code, index) => ({code, owner: Array.get(owners, index), sure: !left}) satisfies Owned)
	}
	if (everyone.clear && everyone.people.length === codes.length) {
		return Array.filter(
			told(everyone.people),
			entry => !Option.exists(entry.owner, owner => Array.contains(gone, owner))
		)
	}
	if (
		!Array.some(everyone.people, traveller => traveller.status === 'cancelled') &&
		// Someone else beside a traveller's one code often only paid, unless theirs is the name nearest it.
		!Option.exists(Array.last(mentions), Struct.get('gone')) &&
		booked.clear &&
		booked.people.length === codes.length
	) {
		return told(booked.people)
	}
	return left ? [] : told([])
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
	// Anyone may be the rider booked without a name, so nobody is a stranger beside one.
	const riders = Array.map(booked, nameOf)
	const elsewhere = Array.some(riders, name => HashSet.size(name) === 0)
		? []
		: pipe(
				board,
				Array.flatMap(Struct.get('travellers')),
				Array.filter(traveller => !Array.contains([...riders, ...Array.map(cancelled, nameOf)], nameOf(traveller)))
			)
	const gone = Array.dedupeWith([...cancelled, ...elsewhere], (one, other) => Equal.equals(nameOf(one), nameOf(other)))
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
