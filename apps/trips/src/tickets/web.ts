import {Array, Option, Struct, pipe} from 'effect'

import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Button, LinkButton} from '@deslop/components/web/controls'
import {Block, BlockLabel, PreviewImage, PreviewFrame} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {TicketStrip, TicketOpen, TicketViewer} from '@deslop/components/web/ticket-strip'

import type {TripsScreen} from '#app'

import {OPENING_TICKET, Preview, TICKET_WORDS} from './view.ts'

import {TRIPS_WORDS} from '#home/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'

function ticketCard(h: WebHost, screen: TripsScreen, doc: TripDocument) {
	if (screen.local && !doc.saved) {
		return Empty(h, {cause: TRIPS_WORDS.reconnect, symbol: STATE_SYMBOLS.offline, title: TICKET_WORDS.offline}).key(
			doc.id
		)
	}
	if (doc.mime === 'application/vnd.apple.pkpass') {
		return screen
			.openDocument(Button(h, {disabled: Option.contains(screen.openingDocument, doc.id)}).key(doc.id), 'click', doc.id)
			.children(doc.label)
	}
	return Preview.match(screen.preview.result(doc.id), {
		Failed: failure =>
			Empty(h, {cause: failure.message, symbol: STATE_SYMBOLS.failed, title: TICKET_WORDS.failed, tone: 'error'}).key(
				doc.id
			),
		Loading: () => Empty(h, {busy: true, title: OPENING_TICKET}).key(doc.id),
		Ready: ready => {
			const image = doc.mime === 'image/jpeg' ? Option.some(ready.uri) : Array.head(ready.pages)
			return screen.preview
				.zoom(TicketOpen(h, `Zoom ${doc.label}`, {code: false}).key(doc.id), 'click', doc.id, false)
				.children(doc.short, ...Option.toArray(Option.map(image, src => PreviewImage(h, {alt: doc.label, src}))))
		}
	})
}
export function ticketBlock(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.tickets)) return false
	const label = screen.tickets.length > 1 ? 'Tickets' : 'Ticket'
	return Block(h, {key: 'ticket', label}).children(
		BlockLabel(h, {count: screen.tickets.length > 1 ? screen.tickets.length : undefined, label}),
		TicketStrip(h).children(Array.map(screen.tickets, doc => ticketCard(h, screen, doc)))
	)
}

export function zoomedTicket(h: WebHost, screen: TripsScreen) {
	const preview = screen.preview
	const linked = Option.filter(screen.ticket, () => screen.ticketChosen)
	const chosen = Option.orElse(preview.zoomed, () => Option.map(linked, Struct.get('id')))
	const close = Option.isSome(preview.zoomed) ? preview.close : screen.closeTicket
	return pipe(
		chosen,
		Option.map(id => {
			const result = preview.result(id)
			if (Option.isSome(preview.zoomed) && preview.code) {
				return (
					Preview.is('Ready')(result) &&
					Option.getOrUndefined(
						Option.map(preview.source(id), src =>
							TicketViewer(h, 'Departure code', close)
								.attr('data-code', '')
								.children(PreviewImage(h, {alt: 'Departure code', src}))
						)
					)
				)
			}
			return Option.getOrUndefined(
				pipe(
					screen.tickets,
					Array.findFirst(doc => doc.id === id),
					Option.map(doc => {
						const viewer = TicketViewer(h, doc.label, close)
						if (!Preview.is('Ready')(result)) {
							return viewer.children(Preview.is('Failed')(result) ? result.message : OPENING_TICKET)
						}
						if (doc.mime === 'image/jpeg') return viewer.children(PreviewImage(h, {alt: doc.label, src: result.uri}))
						if (Array.isReadonlyArrayEmpty(result.pages) && navigator.pdfViewerEnabled) {
							return viewer.children(PreviewFrame(h, {src: `${result.uri}#view=Fit`, title: doc.label}))
						}
						return viewer.children(
							Array.map(result.pages, src => PreviewImage(h, {alt: doc.label, src}).key(src)),
							LinkButton(h, {href: result.uri}).attr('download', 'ticket.pdf').children('Download ticket PDF')
						)
					})
				)
			)
		}),
		Option.getOrUndefined
	)
}
