import {Array, Function, Option, Struct, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {facts, headerActions, list} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {headlineOf} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {line} from '#flights/shared.ts'
import {legStatus} from '#home/web.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'

// The detail's header actions, as the iPhone's toolbar: its ticket filled as the one action the leg asks for, or a menu of each ticket when the booking printed several, then Delete under a menu while the board is live.
function controlsOf(h: WebHost, screen: TripsScreen, id: string, pass: BoardingPass) {
	const tickets = Array.map(pass.documents, doc =>
		Control.cases.Command.make({disabled: screen.pending, id: `ticket:${doc.id}`, label: doc.label})
	)
	return headerActions(h, {
		actions: [
			...(screen.local
				? []
				: Array.match(tickets, {
						onEmpty: () => [],
						onNonEmpty: found =>
							found.length === 1
								? [
										Control.cases.Command.make({
											...found[0],
											label: 'Ticket',
											primary: true,
											symbol: Option.some('ticket')
										})
									]
								: [
										Control.cases.Menu.make({
											id: 'tickets',
											items: found,
											label: 'Tickets',
											primary: true,
											symbol: Option.some('ticket')
										})
									]
					})),
			...(screen.local || screen.stale
				? []
				: [
						Control.cases.Menu.make({
							id: 'more',
							items: [deleteItem(id, {disabled: screen.pending})],
							label: 'More',
							symbol: Option.some('ellipsis')
						})
					])
		],
		// A ticket opens, and Delete asks first, as a leg row's swipe does on the iPhone.
		choose: screen.legAction
	} satisfies ToolbarOptions)
}

// A detail with nothing to show: one centred line, or just the waiting while the board loads.
function unavailable(read: PaneRead) {
	return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one or the most recent past trip, under its number and state.
export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable(LOADING)
			if (screen.missing) return unavailable(PaneRead.Failed({message: 'Not found', retry: false}))
			return unavailable(
				PaneRead.Failed({message: 'Paste or drop a booking email, image, PDF or Wallet pass here.', retry: false})
			)
		},
		onSome: found =>
			({
				// The leg open: its route large over its date, time, stops and operator, then its calls beside its facts, links, onward leg and travellers.
				content: () => {
					// The calls in the leg's colour in the list.
					const tone = pipe(
						screen.itinerary,
						Option.flatMap(flights =>
							pipe(
								flights.sections,
								Array.flatMap(Struct.get('legs')),
								Array.findFirst(leg => leg.id === found.id)
							)
						),
						Option.match({onNone: () => colors.inactive, onSome: leg => colors[leg.state.state]})
					)
					return list(h, {
						key: `flight:${found.id}`,
						rows: [
							h.h2.class('trips-title').children(found.board.from.name, ' → ', found.board.to.name),
							// What the pass counts down to, as under the iPhone's headline, then the leg in a line.
							h.p
								.class('trips-summary')
								.children(
									line([found.board.countdown, Option.some(found.board.summary), Option.some(found.board.airline)])
								),
							h.div.class('trips-detail').children(
								// The leg's calls in order on one line in its state's colour: where it is boarded and where it ends drawn larger, with the platform beside the first.
								h.ol
									.class('trips-stops')
									.style({'--stop': tone})
									.children(
										h.li
											.key('from')
											.attr('data-end', '')
											.children(
												h.span.children(found.board.from.time),
												h.i,
												h.span.children(
													found.board.from.name,
													...Option.toArray(
														pipe(
															found.board.facts,
															Array.findFirst(fact => fact.label === 'Platform'),
															Option.map(platform => h.span.children(`Platform ${platform.value}`))
														)
													),
													...Option.toArray(Option.map(found.board.from.was, was => h.s.children(was)))
												)
											),
										Array.map(found.board.stops, stop =>
											h.li
												.key(stop.id)
												.children(
													h.span.children(Option.getOrElse(stop.value, Function.constant(''))),
													h.i,
													h.span.children(stop.name)
												)
										),
										h.li
											.key('to')
											.attr('data-end', '')
											.children(h.span.children(found.board.to.time), h.i, h.span.children(found.board.to.name))
									),
								facts(h, 'facts', [
									...pipe(
										found.board.facts,
										Array.filter(fact => fact.label !== 'Platform'),
										Array.map(fact => ({label: fact.label, symbol: fact.symbol, value: fact.value}))
									),
									...Array.map(found.board.details, fact => ({
										label: fact.label,
										symbol: fact.symbol,
										value: fact.value
									})),
									// The onward leg opens over this one, so Back returns to it, as on the iPhone.
									...Option.toArray(
										Option.map(found.board.connection, next => ({
											label: 'Next connection',
											symbol: found.board.symbol,
											value: screen
												.connect(
													RowLink(h, Option.some(TripsRoute.print(flightRoute(next.target)))).class(
														'trips-link trips-pair'
													),
													ROW_OPEN,
													next.target
												)
												.children(
													h.span
														.style(
															Option.match(next.status, {
																onNone: () => ({}),
																onSome: status => ({color: colors[status]})
															})
														)
														.children(line([Option.some(next.name), next.value])),
													h.span.children(next.subtitle)
												)
										}))
									),
									{
										label: 'Links',
										symbol: 'mappin' as const,
										value: Array.map(found.board.links, link =>
											h.a
												.key(link.id)
												.class('trips-link')
												.attrs({href: link.url, rel: 'noreferrer', target: '_blank', title: link.subtitle})
												.children(link.name, Icon(h, 'arrow.up.right', 14))
										)
									},
									// Who travels, each with their booking code and, when several share the leg, their seat.
									...Array.match(found.board.travellers, {
										onEmpty: () => [],
										onNonEmpty: travellers => [
											{
												label: 'Travellers',
												symbol: 'chair' as const,
												value: Array.map(travellers, traveller =>
													h.span
														.key(traveller.id)
														.class('trips-pair')
														.children(
															h.span
																.style(
																	Option.match(traveller.status, {
																		onNone: () => ({}),
																		onSome: status => ({color: colors[status]})
																	})
																)
																.children(line([Option.some(traveller.name), traveller.value])),
															h.span.children(traveller.subtitle)
														)
												)
											}
										]
									})
								])
							)
						]
					})
				},
				controls: controlsOf(h, screen, found.id, found.board),
				lead: LogoTile(h, {symbol: found.board.symbol}),
				read: READY,
				// The pass's headline, as the iPhone's pass leads with it.
				status: Option.getOrUndefined(Option.map(headlineOf(found.board), headline => legStatus(h, headline))),
				title: found.board.title
			}) satisfies ColumnOptions<never>
	})
}
