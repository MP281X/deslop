import {Array, Option} from 'effect'

import {command} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {list} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'

import type {TripsScreen} from '#app'

import {Preview} from './view.ts'

import {ticketActions} from '#home/screen.ts'

const ticketView = packageView<{uri: string}>('TripsTicketView', {}, 'TripsTicket')

export function ticketContent(screen: TripsScreen) {
	return Option.match(screen.ticket, {
		onNone: () =>
			list<never>(system, {
				key: 'tickets',
				rows: Array.map(ticketActions(screen), item => command<never>(system, item, screen.legAction))
			}),
		onSome: ticket => {
			if (screen.local && !ticket.saved) {
				return unavailable<never>(system, {
					cause: 'Reconnect to load this ticket.',
					symbol: 'ticket',
					title: 'Unavailable Offline'
				})
			}
			if (ticket.mime === 'application/vnd.apple.pkpass') {
				return Option.contains(screen.openingDocument, ticket.id)
					? system.Progress<never>()
					: screen.openDocument(
							system
								.Button<never>()
								.prop('label', 'Open in Wallet')
								.prop('systemImage', 'ticket')
								.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'glass'})]),
							'buttonPress',
							ticket.id
						)
			}
			return Preview.match(screen.preview.result, {
				Failed: failure =>
					unavailable<never>(system, {
						cause: failure.message,

						symbol: 'ticket',
						title: 'Couldn’t Open Ticket'
					}),
				Loading: () => system.Progress<never>(),
				Ready: ready => ticketView<never>().key(ticket.id).prop('uri', ready.uri)
			})
		}
	})
}
