import {Array, Function, HashSet, Number, Option, String, Struct, pipe} from 'effect'

import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Icon} from '@deslop/components/web'
import {Button, IconButton, LinkButton, SegmentButton, Segmented} from '@deslop/components/web/controls'
import {
	Block,
	BlockLabel,
	Placeholder,
	Preview as PreviewPane,
	PreviewFrame,
	PreviewImage,
	Wrap
} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'

import type {TripsScreen} from '#app'

import {OPENING_TICKET, Preview, TICKET_WORDS} from './view.ts'

import {TRIPS_WORDS, ticketNote} from '#home/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'

// Several tickets for the open day are a choice on their own line inside the block's gutter, each by its short name so the row fits a folded pane; one shows as it is. One that can't open offline can't be chosen.
function chooser(h: WebHost, screen: TripsScreen) {
	if (screen.tickets.length < 2) return undefined
	return Block(h, {key: 'choose'}).children(
		Segmented(h, 'Tickets').children(
			Array.map(screen.tickets, doc =>
				screen.legAction(
					SegmentButton(h, {current: Option.exists(screen.ticket, chosen => chosen.id === doc.id), label: doc.short})
						.key(doc.id)
						.disabled(screen.local && !doc.saved),
					'click',
					() => Option.some(`ticket:${doc.id}`)
				)
			)
		)
	)
}

function ticketView(h: WebHost, screen: TripsScreen, ticket: TripDocument) {
	if (screen.local && !ticket.saved) {
		return Empty(h, {cause: TRIPS_WORDS.reconnect, symbol: STATE_SYMBOLS.offline, title: TICKET_WORDS.offline})
	}
	if (ticket.mime === 'application/vnd.apple.pkpass') {
		return Empty(h, {
			actions: [
				screen
					.openDocument(
						Button(h, {disabled: Option.contains(screen.openingDocument, ticket.id), variant: 'primary'}),
						'click',
						ticket.id
					)
					.children(Icon(h, 'ticket', 14), 'Download Wallet pass')
			],
			// oxlint-disable-next-line @deslop/lint/state-symbol -- A Wallet pass is a ticket to download, not an empty state: it draws the ticket's own symbol.
			symbol: 'ticket',
			title: ticket.label
		})
	}
	return Preview.match(screen.preview.result, {
		Failed: failure =>
			Empty(h, {cause: failure.message, symbol: STATE_SYMBOLS.failed, title: TICKET_WORDS.failed, tone: 'error'}),
		Loading: () => Empty(h, {busy: true, title: OPENING_TICKET}),
		Ready: ready => {
			const pane = PreviewPane(h, {zoomed: ready.zoomed}).key(ticket.id)
			function image(uri: string, page: number) {
				return PreviewImage(h, {alt: page === 0 ? ticket.label : `${ticket.label}, page ${page}`, src: uri})
			}
			if (ticket.mime === 'image/jpeg') return pane.children(image(ready.uri, 0))
			return pane.children(
				...Array.map(ready.pages, (uri, index) => image(uri, Number.increment(index)).key(uri)),
				navigator.pdfViewerEnabled
					? PreviewFrame(h, {src: `${ready.uri}#view=Fit`, title: ticket.label})
					: LinkButton(h, {href: ready.uri}).attr('download', 'ticket.pdf').children('Download ticket PDF')
			)
		}
	})
}

// The open day's tickets under its timeline: a row of each, which opens it in place, a Wallet pass to add or the PDF or picture itself, and closes again.
export function ticketBlock(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.tickets)) return false
	const label = screen.tickets.length > 1 ? 'Tickets' : 'Ticket'
	const zoomable = Option.exists(
		screen.ticket,
		doc => doc.mime !== 'application/vnd.apple.pkpass' && Preview.is('Ready')(screen.preview.result)
	)
	const zoomed = Preview.is('Ready')(screen.preview.result) && screen.preview.result.zoomed
	if (!screen.ticketChosen) {
		// The card's ticket shows under the buttons, so its code is ready at the gate without a tap; the buttons keep only what the card does not show, and several card tickets switch in place.
		const card = Option.filter(screen.dayTicket, () => !Preview.is('Failed')(screen.preview.result))
		const shown = HashSet.fromIterable(Option.isSome(card) ? Array.map(screen.dayTickets, Struct.get('id')) : [])
		const listed = Array.filter(screen.tickets, doc => !HashSet.has(shown, doc.id))
		return Block(h, {key: 'ticket', label}).children(
			BlockLabel(h, {
				count: screen.tickets.length > 1 ? screen.tickets.length : undefined,
				label,
				// The card's ticket opens whole, where it zooms, as a press on its own button did.
				trailing: Option.getOrUndefined(
					Option.map(card, ticket =>
						screen.legAction(
							IconButton(h, {label: 'Zoom ticket', symbol: 'magnifyingglass'}).key('zoom'),
							'click',
							() => Option.some(`ticket:${ticket.id}`)
						)
					)
				)
			}),
			Array.isReadonlyArrayNonEmpty(listed) &&
				Wrap(h).children(
					Array.map(listed, doc => {
						const button = Button(h, {
							disabled: (screen.local && !doc.saved) || Option.contains(screen.openingDocument, doc.id)
						})
							.key(doc.id)
							.attr('title', Option.getOrUndefined(ticketNote(screen, doc)))
						return (
							doc.mime === 'application/vnd.apple.pkpass'
								? screen.openDocument(button, 'click', doc.id)
								: screen.legAction(button, 'click', () => Option.some(`ticket:${doc.id}`))
						).children(Icon(h, doc.symbol, 14), doc.label)
					})
				),
			...pipe(
				card,
				Option.map(ticket => [
					screen.dayTickets.length > 1 &&
						Segmented(h, 'Tickets').children(
							Array.map(screen.dayTickets, doc =>
								screen.chooseDayTicket(
									SegmentButton(h, {current: doc.id === ticket.id, label: doc.short}).key(doc.id),
									'click',
									() => Option.some(doc.id)
								)
							)
						),
					ticketView(h, screen, ticket)
				]),
				Option.getOrElse(Array.empty)
			)
		)
	}
	const note = Option.flatMap(screen.ticket, doc => ticketNote(screen, doc))
	return Block(h, {flush: true, key: 'ticket', label}).children(
		BlockLabel(h, {
			label: Option.match(note, {onNone: Function.constant(label), onSome: found => `${label} · ${found}`}),
			trailing: Wrap(h).children(
				zoomable &&
					screen.preview.zoom(
						IconButton(h, {label: zoomed ? 'Fit ticket' : 'Zoom ticket', pressed: zoomed, symbol: 'magnifyingglass'}),
						'click'
					),
				screen.legAction(IconButton(h, {label: `Close ${String.toLowerCase(label)}`, symbol: 'xmark'}), 'click', () =>
					Option.some('page')
				)
			)
		}),
		// The tickets to switch between take their own line, so a narrow column never pushes them past its edge.
		chooser(h, screen),
		Option.match(screen.ticket, {
			onNone: () => Placeholder(h, TRIPS_WORDS.chooseTicket),
			onSome: ticket => ticketView(h, screen, ticket)
		})
	)
}
