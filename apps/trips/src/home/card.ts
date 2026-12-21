import {Array, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {State} from '@deslop/components/tokens'

import {tripOf} from './screen.ts'
import type {LegCard, Trip} from './screen.ts'

import {FlightId} from '#flights/contract.ts'
import type {FlightList, ImportReceipt} from '#flights/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import {LegActionId} from '#pass/screen.ts'
import {boardingCodes} from '#tickets/codes.ts'
import type {BoardingCode} from '#tickets/codes.ts'

export type Told = typeof Told.Type
// A trip as the iPhone's Swift views draw it, in the app and in the share sheet: the same card from the same JSON, so a ticket read in the sheet is already the trip it opens in Trips.
export const Told = Schema.OptionFromOptionalKey(Schema.String)
export type Ink = typeof Ink.Type
export const Ink = Schema.OptionFromOptionalKey(State)

export type Moved = typeof Moved.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON the Swift views decode
export const Moved = Schema.Struct({tone: Ink, value: Schema.String, was: Told})

export type TripCard = typeof TripCard.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded whole into the JSON the Swift views decode
export const TripCard = Schema.Struct({
	id: FlightId,
	lead: Schema.Struct({note: Schema.String, noteTone: Ink, tone: Ink, value: Schema.String}),
	legs: Schema.Array(
		Schema.Struct({
			actions: Schema.Array(
				Schema.Struct({destructive: Schema.Boolean, id: LegActionId, label: Schema.String, symbol: Schema.String})
			),
			arrives: Moved,
			booking: Told,
			change: Schema.OptionFromOptionalKey(Schema.Struct({text: Schema.String, tone: Ink})),
			departs: Moved,
			failed: Told,
			from: Schema.String,
			id: FlightId,
			label: Schema.String,
			number: Schema.String,
			past: Schema.Boolean,
			places: Schema.String,
			post: Schema.OptionFromOptionalKey(
				Schema.Struct({label: Schema.String, seenAt: Told, tone: Ink, value: Schema.String, was: Told})
			),
			// Its ticket is still being read, so its tiles keep room for the codes on their way.
			reading: Schema.Boolean,
			symbol: Schema.String,
			// Each traveller's place, with the code it is scanned by once their ticket is read.
			tiles: Schema.Array(Schema.Struct({code: Told, name: Told, seat: Told})),
			to: Schema.String,
			// The action that opens its Wallet pass, where no code of its own can be shown.
			wallet: Schema.OptionFromOptionalKey(LegActionId)
		})
	)
})

// Each traveller's code over their seat and name; one code for everyone carries every seat, codes nobody is named on are only counted, and with no code the seats still stand.
export function tilesOf(leg: LegCard, codes: readonly BoardingCode[]) {
	if (Array.isReadonlyArrayEmpty(codes)) {
		return pipe(
			leg.seats,
			Array.filter(seat => Option.isSome(seat.seat)),
			Array.map(seat => ({code: Option.none(), name: seat.name, seat: seat.seat}))
		)
	}
	const everyone = pipe(
		leg.seats,
		Array.map(Struct.get('seat')),
		Array.getSomes,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty)
	)
	return Array.map(codes, (found, index) =>
		Option.match(found.traveller, {
			onNone: () =>
				codes.length === 1
					? {code: Option.some(found.src), name: Option.none(), seat: everyone}
					: {
							code: Option.some(found.src),
							name: Option.some(`${Number.increment(index)} of ${codes.length}`),
							seat: Option.none()
						},
			onSome: traveller => {
				const place = Array.findFirst(leg.seats, seat => seat.traveller === traveller)
				return {
					code: Option.some(found.src),
					name: Option.flatMap(place, Struct.get('name')),
					seat: Option.flatMap(place, Struct.get('seat'))
				}
			}
		})
	)
}

export function tripCard(
	trip: Trip,
	ticketed: (leg: LegCard) => {
		readonly actions: TripCard['legs'][number]['actions']
		readonly codes: Option.Option<readonly BoardingCode[]>
		readonly wallet: Option.Option<LegActionId>
	}
): TripCard {
	return {
		id: trip.id,
		lead: trip.lead,
		legs: Array.map(trip.legs, leg => {
			const ticket = ticketed(leg)
			return {
				...Struct.pick(leg, [
					'arrives',
					'booking',
					'departs',
					'failed',
					'from',
					'id',
					'label',
					'number',
					'past',
					'places',
					'post',
					'symbol',
					'to'
				]),
				actions: ticket.actions,
				change: Option.map(leg.change, Struct.pick(['text', 'tone'])),
				reading: Option.isNone(ticket.codes),
				tiles: tilesOf(leg, Option.getOrElse(ticket.codes, Array.empty<BoardingCode>)),
				wallet: ticket.wallet
			}
		})
	}
}

// The trip a share landed in, as the sheet shows it in the ticket's place: the first day it touched, its own trains alone, each with its codes.
export function sharedCard(receipt: ImportReceipt, flights: FlightList, texts: SharedCodes, now: DateTime.Utc) {
	const touched = HashSet.fromIterable([
		...receipt.inserted.ids,
		...receipt.updated.ids,
		...receipt.unchanged.ids,
		...receipt.cancelled
	])
	const served = Array.filter(flights, flight => HashSet.has(touched, flight.id))
	const tickets = [{codes: Array.map(texts, (text, index) => ({src: `${index}`, text})), served}]
	return pipe(
		itinerary(flights, now, []).sections,
		Array.findFirst(day => Array.some(day.legs, leg => HashSet.has(touched, leg.id))),
		Option.map(day => {
			const trip = tripCard(tripOf(day, now), leg => ({
				actions: [],
				codes: Option.some(
					pipe(
						served,
						Array.findFirst(flight => flight.id === leg.id),
						Option.match({onNone: Array.empty<BoardingCode>, onSome: flight => boardingCodes(tickets, flight)})
					)
				),
				wallet: Option.none()
			}))
			// Said beside a tick, so the time left reads as when: `In 3 days`.
			const when = day.past ? `Travelled ${trip.lead.value}` : `In ${trip.lead.value}`
			return {
				...trip,
				lead: {...trip.lead, value: Option.isSome(trip.lead.tone) ? trip.lead.value : when},
				legs: Array.filter(trip.legs, leg => HashSet.has(touched, leg.id))
			} satisfies TripCard
		})
	)
}

// What the share sheet asks once its ticket is in: the trip it became, with the text of the page each code it found was on, in reading order. A tile's code is that code's place in the list, since the picture itself never leaves the iPhone.
export type SharedCodes = typeof SharedCodes.Type
export const SharedCodes = Schema.Array(Schema.String.check(Schema.isMaxLength(20_000))).check(Schema.isMaxLength(32))
