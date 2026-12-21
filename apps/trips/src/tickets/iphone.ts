import {Array, HashSet, Option, Schema, Struct, pipe} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {fact, linkRow, list} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {STATE_SYMBOLS} from '@deslop/components/sections'

import type {TripsScreen} from '#app'

import {OPENING_TICKET, Preview, TICKET_WORDS} from './view.ts'

import {ticketNote, TRIPS_WORDS} from '#home/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'

export const WALLET = 'application/vnd.apple.pkpass'

// Tall enough for a ticket's code to scan beside its journey.
const TICKET_HEIGHT = 320

const ticketView = packageView<{label: string; uri: string}>('TripsTicketView', {}, 'TripsTicket')

// A ticket as a row on its leg's page: a Wallet pass opens Wallet, any other file opens here; one this device can't reach says so and opens nothing.
function ticketRow(screen: TripsScreen, theme: Theme, doc: TripDocument) {
	const options = {id: `ticket:${doc.id}`, name: doc.label, subtitle: Option.getOrUndefined(ticketNote(screen, doc))}
	if (screen.local && !doc.saved) return fact<never>(system, theme, options)
	if (doc.mime === WALLET) {
		return linkRow<never>(
			system,
			theme,
			{...options, opens: 'outside', pending: Option.contains(screen.openingDocument, doc.id)},
			el => screen.openDocument(el, 'buttonPress', doc.id)
		)
	}
	return linkRow<never>(system, theme, {...options, opens: 'inside'}, el =>
		screen.legAction(el, 'buttonPress', () => Option.some(`ticket:${doc.id}`))
	)
}

export function ticketRows(screen: TripsScreen, theme: Theme, documents: readonly TripDocument[]) {
	return Array.map(documents, doc => ticketRow(screen, theme, doc))
}

// The open day's ticket card under its journey, so its code is ready at the gate without a tap: a switch between the day's tickets when it has several, then the one chosen at its full height from the first moment, so nothing below moves when it lands. None when it cannot open; the list below then offers it.
export function dayTicketView(screen: TripsScreen) {
	return pipe(
		screen.dayTicket,
		Option.filter(() => !screen.ticketChosen && !Preview.is('Failed')(screen.preview.result)),
		Option.map(ticket => {
			const frame = [
				Modifier.cases.frame.make({height: Option.some(TICKET_HEIGHT)}),
				Modifier.cases.accessibilityLabel.make({label: ticket.label})
			]
			const card = Preview.match(screen.preview.result, {
				Failed: () => system.Column<never>().key(`day-ticket:${ticket.id}`).prop('modifiers', frame),
				Loading: () =>
					system
						.Column<never>()
						.key(`day-ticket:${ticket.id}`)
						.prop('modifiers', frame)
						.children(unavailable<never>(system, {title: OPENING_TICKET})),
				Ready: ready =>
					system
						.Column<never>()
						.key(`day-ticket:${ticket.id}`)
						.prop('modifiers', frame)
						.children(ticketView<never>().key(ticket.id).prop('label', ticket.label).prop('uri', ready.uri))
			})
			if (screen.dayTickets.length < 2) return [card]
			return [
				screen.chooseDayTicket(
					system
						.Picker<never>()
						.key('day-tickets')
						.prop('label', 'Tickets')
						.prop('selection', ticket.id)
						.prop('modifiers', [Modifier.cases.pickerStyle.make({style: 'segmented'})])
						.children(
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									...Array.map(screen.dayTickets, doc =>
										system
											.Text<never>()
											.key(doc.id)
											.prop('text', doc.short)
											.prop('modifiers', [Modifier.cases.tag.make({tag: doc.id})])
									)
								)
						),
					'selectionChange',
					payload =>
						Option.map(
							Schema.decodeUnknownOption(Schema.Struct({selection: Schema.NonEmptyString}))(payload),
							Struct.get('selection')
						)
				),
				card
			]
		})
	)
}

// The day's tickets the card above does not already show: a Wallet pass, one this device cannot reach, or any while the card cannot open.
export function listedTickets(screen: TripsScreen) {
	const shown = HashSet.fromIterable(
		Option.isSome(dayTicketView(screen)) ? Array.map(screen.dayTickets, Struct.get('id')) : []
	)
	return Array.filter(screen.tickets, doc => doc.mime !== WALLET && !HashSet.has(shown, doc.id))
}

export function ticketContent(screen: TripsScreen, theme: Theme) {
	return Option.match(screen.ticket, {
		onNone: () => list<never>(system, {key: 'tickets', rows: ticketRows(screen, theme, screen.tickets)}),
		onSome: ticket => {
			if (screen.local && !ticket.saved) {
				return unavailable<never>(system, {
					cause: TRIPS_WORDS.reconnect,
					symbol: STATE_SYMBOLS.offline,
					title: TICKET_WORDS.offline
				})
			}
			if (ticket.mime === WALLET) return list<never>(system, {key: 'tickets', rows: ticketRow(screen, theme, ticket)})
			return Preview.match(screen.preview.result, {
				Failed: failure =>
					unavailable<never>(system, {
						cause: failure.message,
						symbol: STATE_SYMBOLS.failed,
						title: TICKET_WORDS.failed
					}),
				// The page the ticket will fill, worded as the web words it, so nothing moves but the ticket when it lands.
				Loading: () => unavailable<never>(system, {title: OPENING_TICKET}),
				Ready: ready => ticketView<never>().key(ticket.id).prop('label', ticket.label).prop('uri', ready.uri)
			})
		}
	})
}
