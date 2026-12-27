import './layout.css'

import {Array, Function, Option, pipe} from 'effect'

import type {Press} from '@deslop/components/model'
import {IconButton, LinkButton} from '@deslop/components/web/controls'
import {PreviewFrame, PreviewImage} from '@deslop/components/web/detail'
import {MediaImage, Viewer} from '@deslop/components/web/media'
import type {WebHost} from '@deslop/components/web/page'
import {textStyle} from '@deslop/components/web/type'

import type {TripsScreen} from '#app.ts'

import {boarding} from '#home/screen.ts'
import {OPENING_TICKET, Preview} from '#previews/screen.ts'

const TICKET = 'Ticket'

// A ticket or a code over the whole page, closed by its button or Escape.
function TicketViewer<M>(h: WebHost<M>, label: string, dismiss: Press, options: {readonly code?: boolean} = {}) {
	return dismiss(
		// Its own element each time it opens: without a key it takes the closed question's, still scrolled as it was left.
		Viewer(h, options.code === true ? 'paper' : 'document')
			.key('ticket')
			.modal(true)
			.attr('aria-label', label)
			.on('cancel', Function.constUndefined, {preventDefault: 'always'}),
		'cancel'
	).children(dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click'))
}

// What opens over the trip: a code as large as the window allows, or the ticket as it was sent.
export function openedTicket(h: WebHost, screen: TripsScreen) {
	return Option.getOrUndefined(
		pipe(
			screen.preview.zoomed,
			Option.map(code =>
				TicketViewer(h, 'Code', screen.preview.close, {code: true}).children(
					// The others of its ride follow, each on a page of its own with whose it is, so no scanner reads two.
					...Array.map(
						Array.dedupe([
							code.src,
							...Array.flatMap(Option.toArray(screen.opened), id => boarding({id}, screen).codes)
						]),
						src =>
							h.figure
								.attrs(textStyle('caption'))
								.key(src)
								.children(MediaImage(h).attrs({alt: 'Code', src}), h.figcaption.children(code.text))
					)
				)
			),
			Option.orElse(() =>
				pipe(
					screen.ticket,
					Option.filter(doc => doc.mime !== 'application/vnd.apple.pkpass'),
					Option.map(doc => {
						const viewer = TicketViewer(h, TICKET, screen.closeTicket)
						return Preview.match(screen.preview.result(doc.id), {
							Failed: failure => viewer.children(failure.message),
							Loading: () => viewer.children(OPENING_TICKET),
							Ready: ready => {
								if (doc.mime === 'image/jpeg') return viewer.children(PreviewImage(h, {alt: TICKET, src: ready.uri}))
								if (Array.isReadonlyArrayEmpty(ready.pages) && navigator.pdfViewerEnabled) {
									return viewer.children(PreviewFrame(h, {src: `${ready.uri}#view=Fit`, title: TICKET}))
								}
								return viewer.children(
									Array.map(ready.pages, page => PreviewImage(h, {alt: TICKET, src: page.src}).key(page.src)),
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
