import {Array, Boolean, Equal, Function, HashSet, Option, Order, Result, String, pipe} from 'effect'

import type {Traveller} from './contract.ts'
import type {SavedTraveller} from './saved.ts'
import {isBooked} from './shared.ts'

// Titles a pass prints after a name, which say nothing about who travels.
const TITLES = ['MR', 'MRS', 'MS', 'MISS', 'MSTR', 'DR']

// A field as printed, so "abc123 " and "ABC123" are the same code.
function printed(value: Option.Option<string>) {
	return pipe(value, Option.map(String.trim), Option.map(String.toUpperCase), Option.filter(String.isNonEmpty))
}

export function codeOf(traveller: Traveller) {
	return printed(traveller.confirmation)
}

// An e-ticket number as its digits, so "125-2345678901" and "1252345678901" are one ticket.
export function ticketOf(traveller: Traveller) {
	return pipe(printed(traveller.ticket), Option.map(String.replaceAll(/\D/gu, '')), Option.filter(String.isNonEmpty))
}

// A name as a pass or a booking prints it, so ROSSI/MATTEO MR and Matteo Rossi are one person: its words in any script and any order, without case, accents or titles.
export function nameOf(traveller: Traveller) {
	return pipe(
		traveller.name,
		Option.map(name =>
			pipe(
				name,
				String.normalize('NFD'),
				String.replaceAll(/[̀-ͯ]/gu, ''),
				String.normalize('NFC'),
				String.toUpperCase,
				String.split(/[^\p{L}\p{M}\p{N}]+/u),
				Array.filter(word => String.isNonEmpty(word) && !Array.contains(TITLES, word)),
				Array.sort(String.Order),
				Array.join(' ')
			)
		),
		Option.filter(String.isNonEmpty)
	)
}

export function newer<A>(existing: Option.Option<A>, incoming: Option.Option<A>) {
	return Option.orElse(incoming, () => existing)
}

function differ(left: Option.Option<string>, right: Option.Option<string>) {
	return Option.exists(left, one => Option.exists(right, other => other !== one))
}

export function agree(left: Option.Option<string>, right: Option.Option<string>) {
	return Option.isSome(left) && Equal.equals(left, right)
}

type Evidence = {readonly code: boolean; readonly name: boolean; readonly ticket: boolean}

type Candidate = {readonly evidence: Evidence; readonly index: number}

// The e-ticket counts most, then the name and the reservation.
const bySurety = Order.combineAll([
	Order.mapInput(Order.Boolean, (candidate: Candidate) => candidate.evidence.ticket),
	Order.mapInput(Order.Boolean, (candidate: Candidate) => candidate.evidence.name),
	Order.mapInput(Order.Boolean, (candidate: Candidate) => candidate.evidence.code)
])

function evidenceBetween(held: Traveller, incoming: Traveller) {
	return {
		code: agree(codeOf(held), codeOf(incoming)),
		name: agree(nameOf(held), nameOf(incoming)),
		ticket: agree(ticketOf(held), ticketOf(incoming))
	} satisfies Evidence
}

// An incomplete identity that could mean either of two travellers changes neither.
function chosen<A extends Candidate>(candidates: readonly A[]) {
	return pipe(
		candidates,
		Array.match({onEmpty: () => [], onNonEmpty: found => [Array.max(found, bySurety)]}),
		Array.flatMap(best => Array.filter(candidates, candidate => bySurety(candidate, best) === 0)),
		best => Option.filter(Array.head(best), () => best.length === 1)
	)
}

// The boarding-pass badge alone says nothing about where the seat came from.
function passSeatOf(traveller: SavedTraveller) {
	return Option.filter(traveller.seat, () => traveller.seatOnPass === true)
}

// Keep the newest seat printed on a pass, otherwise the newest seat the booking supplied.
function updated(held: SavedTraveller, incoming: SavedTraveller) {
	const passSeat = newer(passSeatOf(held), passSeatOf(incoming))
	return {
		boardingGroup: newer(held.boardingGroup, incoming.boardingGroup),
		boardingPass: held.boardingPass || incoming.boardingPass,
		confirmation: newer(held.confirmation, incoming.confirmation),
		name: newer(held.name, incoming.name),
		seat: Option.orElse(passSeat, () => newer(held.seat, incoming.seat)),
		...(Option.isSome(passSeat) && {seatOnPass: true as const}),
		status: incoming.status,
		ticket: newer(held.ticket, incoming.ticket)
	} satisfies SavedTraveller
}

export type Seating = {readonly matchedCancellations: number; readonly travellers: readonly SavedTraveller[]}

// A traveller the ticket names nobody for, who speaks for their whole reservation.
function wholeBooking(traveller: Traveller) {
	return Option.isNone(traveller.name) && Option.isNone(traveller.seat)
}

// A traveller the flight does not hold joins it while their reservation stands; a cancellation of someone it never held changes nothing.
function joined(seating: Seating, incoming: SavedTraveller) {
	if (!isBooked(incoming)) return seating
	return {...seating, travellers: [...seating.travellers, incoming]}
}

type SeatMatch = Candidate & {readonly traveller: SavedTraveller}

// Fold the saved facts in their existing order, then update the first place with the incoming document.
function seatedMatches(seating: Seating, incoming: SavedTraveller, matches: Array.NonEmptyReadonlyArray<SeatMatch>) {
	const first = Array.headNonEmpty(matches)
	const held = Array.reduce(Array.tailNonEmpty(matches), first.traveller, (traveller, match) =>
		updated(traveller, match.traveller)
	)
	const indices = HashSet.fromIterable(Array.map(matches, match => match.index))
	return {
		matchedCancellations:
			seating.matchedCancellations +
			Boolean.match(isBooked(incoming), {onFalse: Function.constant(1), onTrue: Function.constant(0)}),
		travellers: Array.filterMap(seating.travellers, (traveller, index) => {
			if (index === first.index) return Result.succeed(updated(held, incoming))
			if (HashSet.has(indices, index)) return Result.failVoid
			return Result.succeed(traveller)
		})
	}
}

// Each ticket adds the travellers it names, so passes shared for other people fill one flight, and updates the ones already on it.
export function seatTicket(existing: readonly SavedTraveller[], entries: readonly SavedTraveller[]) {
	return Array.reduce(
		entries,
		{matchedCancellations: 0, travellers: existing},
		(seating: Seating, incoming: SavedTraveller) => {
			// A ticket that names nobody and prints no seat speaks for its whole reservation, such as the booking's cancellation, but only for the travellers holding its code whose reservation still stands, so a cancelled one is reinstated only by a ticket naming them. With no code, or one nobody holds, a reservation that stands joins a flight nobody is on yet, or with its code any flight, and otherwise it changes nobody.
			if (wholeBooking(incoming)) {
				function holds(held: Traveller) {
					return agree(codeOf(held), codeOf(incoming))
				}
				if (Array.some(seating.travellers, holds)) {
					return {
						...seating,
						matchedCancellations:
							seating.matchedCancellations +
							Boolean.match(isBooked(incoming), {onFalse: Function.constant(1), onTrue: Function.constant(0)}),
						travellers: Array.map(seating.travellers, held =>
							Boolean.match(holds(held) && isBooked(held), {onFalse: () => held, onTrue: () => updated(held, incoming)})
						)
					}
				}
				if (isBooked(incoming) && (Array.isReadonlyArrayEmpty(seating.travellers) || Option.isSome(codeOf(incoming)))) {
					return {...seating, travellers: [...seating.travellers, incoming]}
				}
				return seating
			}
			const held = Array.map(seating.travellers, (traveller, index) => ({
				evidence: evidenceBetween(traveller, incoming),
				index,
				traveller
			}))
			const named = Array.filter(held, match => match.evidence.name && match.evidence.code)
			if (Array.isArrayNonEmpty(named)) {
				return pipe(
					[
						Array.filter(named, match => match.evidence.ticket),
						Array.filter(named, match => Option.isNone(ticketOf(match.traveller))),
						Array.filter(named, () => Option.isNone(ticketOf(incoming)) && named.length === 1)
					],
					Array.findFirst(Array.isArrayNonEmpty),
					Option.match({
						onNone: () => joined(seating, incoming),
						onSome: matches => seatedMatches(seating, incoming, matches)
					})
				)
			}
			const candidates = Array.filter(
				held,
				match =>
					match.evidence.ticket ||
					((match.evidence.code || match.evidence.name) &&
						!differ(codeOf(match.traveller), codeOf(incoming)) &&
						!differ(ticketOf(match.traveller), ticketOf(incoming)) &&
						!differ(nameOf(match.traveller), nameOf(incoming)))
			)
			if (Array.isArrayEmpty(candidates)) return joined(seating, incoming)
			return Option.match(chosen(candidates), {
				onNone: () => seating,
				onSome: match => seatedMatches(seating, incoming, [match])
			})
		}
	)
}

// A traveller a segment would take off another flight, by their place there, and which of the segment's travellers takes them; identified when one e-ticket says they are the same person.
export type Leaver = {readonly identified: boolean; readonly index: number; readonly mover: number}
export function among(leavers: readonly Leaver[]) {
	return (index: number) => Array.some(leavers, leaver => leaver.index === index)
}
export function leaversOf(travellers: readonly Traveller[], movers: readonly Traveller[]) {
	return Array.flatten(
		Array.mapAccum(movers, Array.empty<Leaver>(), (taken, mover, at) => {
			const available = Array.filterMap(travellers, (held, index) => {
				if (!isBooked(held) || among(taken)(index)) return Result.failVoid
				return Result.succeed({evidence: evidenceBetween(held, mover), held, index})
			})
			const found = Boolean.match(wholeBooking(mover), {
				onFalse: () =>
					pipe(
						available,
						Array.filter(
							match =>
								match.evidence.ticket ||
								(match.evidence.code && match.evidence.name && !differ(ticketOf(match.held), ticketOf(mover)))
						),
						chosen,
						Option.map(match => ({identified: match.evidence.ticket, index: match.index, mover: at})),
						Option.toArray
					),
				onTrue: () =>
					pipe(
						available,
						Array.filter(match => match.evidence.code),
						Array.map(match => ({identified: false, index: match.index, mover: at}))
					)
			})
			return [Array.appendAll(taken, found), found]
		})[1]
	)
}
