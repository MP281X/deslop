import {Array, Number, Option, Schema, Struct, pipe} from 'effect'

import type {SymbolName} from '@deslop/components/model'

import type {Flight} from '#flights/contract.ts'
import {PLACE_WORDS, isBooked} from '#flights/shared.ts'
import type {TripDay, TripDocument} from '#itinerary/screen.ts'
import {Message} from '#workspace/screen.ts'

// Names one action of one leg, `<leg>:ticket:<document>`, in every menu that offers it.
export type LegActionId = typeof LegActionId.Type
export const LegActionId = Schema.NonEmptyString.pipe(Schema.brand('LegActionId'))

// One thing to do with a leg, in its context menu on the iPhone and its More menu on the web.
export type LegAction = {
	readonly destructive: boolean
	// Where it leads in a browser, which opens it as a link.
	readonly href: Option.Option<string>
	readonly id: LegActionId
	readonly label: string
	readonly message: Message
	readonly symbol: SymbolName
}

// Everything a leg offers beyond what its card already shows: its ticket as it was sent, its stations in Maps, the operator's own tracker, and its delete, last. A saved board opens only the tickets kept with it and takes no delete.
export function legActions(
	day: TripDay,
	index: number,
	options: {readonly documents: readonly TripDocument[]; readonly live: boolean; readonly local: boolean}
) {
	const leg = day.legs[index] ?? Array.headNonEmpty(day.legs)
	const tickets = Array.filter(options.documents, doc => doc.flightId === leg.id && (!options.local || doc.saved))
	function idOf(name: string) {
		return LegActionId.make(`${leg.id}:${name}`)
	}
	function maps(id: string, name: string, url: string) {
		return {
			destructive: false,
			href: Option.some(url),
			id: idOf(id),
			label: PLACE_WORDS.maps(name),
			message: Message.OpenUrl({url}),
			symbol: 'location'
		} satisfies LegAction
	}
	return [
		...Array.map(tickets, (doc, position) => {
			const wallet = doc.mime === 'application/vnd.apple.pkpass'
			const numbered = tickets.length > 1 ? `Open ticket ${Number.increment(position)}` : 'Open ticket'
			return {
				destructive: false,
				href: Option.none(),
				id: idOf(`ticket:${doc.id}`),
				label: wallet ? 'Open in Wallet' : numbered,
				message: wallet
					? Message.OpenDocument({id: doc.id})
					: Message.Select({document: Option.some(doc.id), id: leg.id}),
				symbol: doc.symbol
			} satisfies LegAction
		}),
		maps('from', leg.from, leg.fromMapUrl),
		maps('to', leg.to, leg.toMapUrl),
		...Option.toArray(
			Option.map(
				leg.trackUrl,
				url =>
					({
						destructive: false,
						href: Option.some(url),
						id: idOf('track'),
						label: 'Track on FlixBus',
						message: Message.OpenUrl({url}),
						symbol: 'bus'
					}) satisfies LegAction
			)
		),
		...(options.live
			? [
					{
						destructive: true,
						href: Option.none(),
						id: idOf('delete'),
						label: `Delete ${leg.number}`,
						message: Message.DeleteLeg({id: leg.id}),
						symbol: 'trash'
					} satisfies LegAction
				]
			: [])
	] satisfies readonly LegAction[]
}

// What the booking calls itself, for a counter or a call: each reference once.
export function bookingLine(flight: Flight) {
	return pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.map(Struct.get('confirmation')),
		Array.getSomes,
		Array.dedupe,
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(found => `Booking ${Array.join(found, ', ')}`)
	)
}
