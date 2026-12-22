import {Array, Option, pipe} from 'effect'

import {LinkButton} from '@deslop/components/web/controls'
import {PreviewFrame, PreviewImage} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'
import {TicketViewer} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app'

import {OPENING_TICKET, Preview} from './view.ts'

// What opens over the trip: a code as large as the window allows, or the ticket as it was sent.
export function openedTicket(h: WebHost, screen: TripsScreen) {
	return Option.getOrUndefined(
		pipe(
			screen.preview.zoomed,
			Option.map(code =>
				TicketViewer(h, 'Code', screen.preview.close, {caption: code.text, code: true}).children(
					PreviewImage(h, {alt: 'Code', src: code.src})
				)
			),
			Option.orElse(() =>
				pipe(
					screen.ticket,
					Option.filter(doc => screen.ticketChosen && doc.mime !== 'application/vnd.apple.pkpass'),
					Option.map(doc => {
						const viewer = TicketViewer(h, doc.label, screen.closeTicket)
						return Preview.match(screen.preview.result(doc.id), {
							Failed: failure => viewer.children(failure.message),
							Loading: () => viewer.children(OPENING_TICKET),
							Ready: ready => {
								if (doc.mime === 'image/jpeg') return viewer.children(PreviewImage(h, {alt: doc.label, src: ready.uri}))
								if (Array.isReadonlyArrayEmpty(ready.pages) && navigator.pdfViewerEnabled) {
									return viewer.children(PreviewFrame(h, {src: `${ready.uri}#view=Fit`, title: doc.label}))
								}
								return viewer.children(
									Array.map(ready.pages, page => PreviewImage(h, {alt: doc.label, src: page.src}).key(page.src)),
									LinkButton(h, {href: ready.uri}).attr('download', 'ticket.pdf').children('Download ticket PDF')
								)
							}
						})
					})
				)
			)
		)
	)
}
