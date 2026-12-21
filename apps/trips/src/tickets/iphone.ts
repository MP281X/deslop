import {Array, HashSet, Option, Struct} from 'effect'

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

const ticketView = packageView<{
	cards: readonly {error: string; id: string; label: string; uri: string}[]
	code: string
	label: string
	uri: string
}>('TripsTicketView', {}, 'TripsTicket')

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

export function gateCode(code: string) {
	return ticketView<never>().key('gate').prop('code', code)
}

export function dayTicketView(screen: TripsScreen) {
	const cards = Array.map(screen.dayTickets, doc => {
		const result = screen.preview.result(doc.id)
		return {
			error: Preview.is('Failed')(result) ? result.message : '',
			id: doc.id,
			label: doc.short,
			uri: Preview.is('Ready')(result) ? result.uri : ''
		}
	})
	return ticketView<never>().key('strip').prop('cards', cards)
}

export function listedTickets(screen: TripsScreen) {
	const shown = HashSet.fromIterable(Array.map(screen.dayTickets, Struct.get('id')))
	return Array.filter(screen.tickets, doc => !HashSet.has(shown, doc.id))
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
			return Preview.match(screen.preview.result(ticket.id), {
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
