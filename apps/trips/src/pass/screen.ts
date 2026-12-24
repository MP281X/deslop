import {Array, Number, Option, Schema} from 'effect'

import type {SymbolName} from '@deslop/components/model'

import type {Leg} from '#itinerary/shared.ts'
import type {DocumentId, RideDocument} from '#rides/contract.ts'
import {PLACE_WORDS} from '#rides/shared.ts'
import {Message} from '#workspace/screen.ts'

// Names one action of one leg, `<leg>:ticket:<document>`, in every menu that offers it.
export type LegActionId = typeof LegActionId.Type
export const LegActionId = Schema.NonEmptyString.pipe(Schema.brand('LegActionId'))

// One thing to do with a leg, in its touch menu on the iPhone and its More menu on the web: a message, or a link the menu opens itself.
export type LegAction = {
	readonly destructive: boolean
	readonly href: Option.Option<string>
	readonly id: LegActionId
	readonly label: string
	readonly message: Option.Option<Message>
	readonly symbol: SymbolName
}

// A ticket of a leg, and whether this device keeps it.
export type LegTicket = {readonly id: DocumentId; readonly mime: RideDocument['mime']; readonly saved: boolean}

// Everything a leg offers beyond what its card already shows: its ticket as it was sent, its stations in Maps, the operator's own tracker, and its delete, last. A saved board opens only the tickets kept with it and takes no delete.
export function legActions(
	leg: Leg,
	options: {readonly documents: readonly LegTicket[]; readonly live: boolean; readonly local: boolean}
) {
	const tickets = Array.filter(options.documents, doc => !options.local || doc.saved)
	function idOf(name: string) {
		return LegActionId.make(`${leg.id}:${name}`)
	}
	function maps(id: string, name: string, url: string) {
		return {
			destructive: false,
			href: Option.some(url),
			id: idOf(id),
			label: PLACE_WORDS.maps(name),
			message: Option.none(),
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
				message: Option.some(wallet ? Message.OpenDocument({id: doc.id}) : Message.Select({id: doc.id})),
				symbol: wallet ? 'ticket' : 'doc.text'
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
						message: Option.none(),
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
						message: Option.some(Message.DeleteLeg({id: leg.id})),
						symbol: 'trash'
					} satisfies LegAction
				]
			: [])
	] satisfies readonly LegAction[]
}
