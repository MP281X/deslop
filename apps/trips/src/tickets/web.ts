import {Array, Number, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {list} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {Preview} from './view.ts'

import {ticketActions} from '#home/screen.ts'

export function ticketContent(h: WebHost, screen: TripsScreen) {
	return Option.match(screen.ticket, {
		onNone: () =>
			list(h, {
				key: 'tickets',
				rows: Array.map(ticketActions(screen), item =>
					screen
						.legAction(
							h.button.key(item.id).class('split-button trips-choice').attr('type', 'button').disabled(item.disabled),
							'click',
							() => Option.some(item.id)
						)
						.children(item.label)
				)
			}),
		onSome: ticket => {
			if (screen.local && !ticket.saved) return h.p.children('Reconnect to load this ticket.')
			if (ticket.mime === 'application/vnd.apple.pkpass') {
				return screen
					.openDocument(
						h.button
							.class('split-button')
							.attr('type', 'button')
							.disabled(Option.contains(screen.openingDocument, ticket.id)),
						'click',
						ticket.id
					)
					.children('Download Wallet pass')
			}
			return Preview.match(screen.preview.result, {
				Failed: failure => h.p.attr('role', 'alert').children(failure.message),
				Loading: () => h.p.attr('role', 'status').children('Opening ticket…'),
				Ready: ready => {
					const view = h.div.key(ticket.id).class('trips-preview')
					function image(uri: string, page: number) {
						return screen.preview
							.zoom(
								h.button.attrs({
									'aria-label': ready.zoomed ? 'Fit ticket' : 'Zoom ticket',
									'aria-pressed': ready.zoomed ? 'true' : 'false',
									type: 'button'
								}),
								'click'
							)
							.children(h.img.attrs({alt: page === 0 ? ticket.label : `${ticket.label}, page ${page}`, src: uri}))
					}
					if (ticket.mime === 'image/jpeg') return view.children(image(ready.uri, 0))
					return view.children(
						...Array.map(ready.pages, (uri, index) => image(uri, Number.increment(index)).key(uri)),
						navigator.pdfViewerEnabled
							? h.iframe.attrs({src: `${ready.uri}#view=Fit`, title: ticket.label})
							: h.a
									.class('split-button')
									.attrs({download: 'ticket.pdf', href: ready.uri})
									.children('Download ticket PDF')
					)
				}
			})
		}
	})
}
