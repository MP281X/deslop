import {Array, Function, Number, Option, pipe} from 'effect'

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
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'

import type {TripsScreen} from '#app'

import {OPENING_TICKET, Preview} from './view.ts'

import {TRIPS_WORDS, ticketLabel, ticketNote} from '#home/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'

// Several tickets for the open leg are a choice in the block's label; one shows as it is. Offline each says whether it opens, as the iPhone's menu does; online their names stay short enough for one row.
function chooser(h: WebHost, screen: TripsScreen) {
	if (screen.tickets.length < 2) return undefined
	return Segmented(h, 'Tickets').children(
		Array.map(screen.tickets, doc =>
			screen.legAction(
				SegmentButton(h, {
					current: Option.exists(screen.ticket, chosen => chosen.id === doc.id),
					label: screen.local ? ticketLabel(screen, doc) : doc.label
				})
					.key(doc.id)
					.disabled(screen.local && !doc.saved),
				'click',
				() => Option.some(`ticket:${doc.id}`)
			)
		)
	)
}

function ticketView(h: WebHost, screen: TripsScreen, ticket: TripDocument) {
	if (screen.local && !ticket.saved) return Notice(h, {text: TRIPS_WORDS.reconnect, tone: 'warning'})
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
			symbol: 'ticket',
			title: ticket.label
		})
	}
	return Preview.match(screen.preview.result, {
		Failed: failure => Notice(h, {text: failure.message, tone: 'error'}),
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

// The open leg's ticket under its timeline: a Wallet pass to add, or the PDF or picture itself.
export function ticketBlock(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.tickets)) return false
	const zoomable = Option.exists(
		screen.ticket,
		doc => doc.mime !== 'application/vnd.apple.pkpass' && Preview.is('Ready')(screen.preview.result)
	)
	const zoomed = Preview.is('Ready')(screen.preview.result) && screen.preview.result.zoomed
	// Several tickets name themselves in the chooser, which takes the label's place.
	const several = screen.tickets.length > 1
	// Whether the ticket opens offline, in the iPhone's words.
	const saved = pipe(
		screen.ticket,
		Option.flatMap(doc => ticketNote(screen, doc)),
		Option.match({onNone: Function.constant('Ticket'), onSome: note => `Ticket · ${note}`})
	)
	return Block(h, {flush: true, key: 'ticket', label: 'Ticket'}).children(
		BlockLabel(h, {
			label: several ? undefined : saved,
			trailing: Wrap(h).children(
				chooser(h, screen),
				zoomable &&
					screen.preview.zoom(
						IconButton(h, {label: zoomed ? 'Fit ticket' : 'Zoom ticket', pressed: zoomed, symbol: 'magnifyingglass'}),
						'click'
					)
			)
		}),
		Option.match(screen.ticket, {
			onNone: () => Placeholder(h, TRIPS_WORDS.chooseTicket),
			onSome: ticket => ticketView(h, screen, ticket)
		})
	)
}
