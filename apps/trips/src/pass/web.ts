import {Array, Function, Option, Struct, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {colors, stateTone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {PrimaryButton, facts, headerActions, list} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {headlineOf} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {legStatus} from '#home/web.ts'

// The leg open: its route large over its date, time, stops and operator, then its calls beside its ticket, maps and travellers.
function passList(h: WebHost, screen: TripsScreen, id: string, pass: BoardingPass, tone: string) {
	return list(h, {
		key: `flight:${id}`,
		rows: [
			h.h2.class('trips-title').children(pass.from.name, ' → ', pass.to.name),
			h.p.class('trips-summary').children(pass.summary),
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
								h.span.children(pass.from.time),
								h.i,
								h.span.children(
									pass.from.name,
									...Option.toArray(
										pipe(
											pass.facts,
											Array.findFirst(fact => fact.label === 'Platform'),
											Option.map(found => h.span.children(`Platform ${found.value}`))
										)
									),
									...Option.toArray(Option.map(pass.from.was, was => h.s.children(was)))
								)
							),
						Array.map(pass.stops, stop =>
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
							.children(h.span.children(pass.to.time), h.i, h.span.children(pass.to.name))
					),
				facts(h, 'facts', [
					...(screen.local || Array.isReadonlyArrayEmpty(pass.documents)
						? []
						: [
								{
									label: 'Ticket',
									symbol: 'ticket' as const,
									value: Array.map(pass.documents, doc => h.span.key(doc.id).children(doc.kind))
								}
							]),
					...pipe(
						pass.facts,
						Array.filter(fact => fact.label !== 'Platform'),
						Array.map(fact => ({label: fact.label, value: fact.value}))
					),
					...Array.map(pass.details, fact => ({label: fact.label, value: fact.value})),
					{
						label: 'Maps',
						symbol: 'mappin' as const,
						value: Array.map(pass.links, link =>
							h.a
								.key(link.id)
								.class('trips-link')
								.attrs({href: link.url, rel: 'noreferrer', target: '_blank', title: link.subtitle})
								.children(link.name, Icon(h, 'arrow.up.right', 14))
						)
					},
					...(pass.travellerCount > 0
						? [{label: 'Travellers', symbol: 'chair' as const, value: `${pass.travellerCount}`}]
						: [])
				])
			)
		]
	})
}

// The detail's header actions: its ticket, filled as the one action the leg asks for, then Delete under a menu while the board is live.
function controlsOf(h: WebHost, screen: TripsScreen, id: string, pass: BoardingPass) {
	return [
		...Option.toArray(
			pipe(
				Array.head(pass.documents),
				Option.filter(() => !screen.local),
				Option.map(doc =>
					screen
						.openDocument(PrimaryButton(h, {disabled: screen.pending}), 'click', doc.id)
						.key('ticket')
						.attrs({'aria-label': `Open ${doc.label}`, title: doc.label})
						.children(Icon(h, 'ticket', 14), h.span.class('split-action-label').children('Ticket'))
				)
			)
		),
		headerActions(h, {
			actions:
				screen.local || screen.stale
					? []
					: [
							Control.cases.Menu.make({
								id: 'more',
								items: [deleteItem(id, {disabled: screen.pending})],
								label: 'More',
								symbol: Option.some('ellipsis')
							})
						],
			choose: (el, event, idOf) =>
				screen.requestDelete(el, event, payload => Option.filter(idOf(payload), found => found === id))
		} satisfies ToolbarOptions)
	]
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
				PaneRead.Failed({message: 'Add a booking, or paste or drop an image, PDF or Wallet pass here.', retry: false})
			)
		},
		onSome: found => {
			const state = pipe(
				screen.itinerary,
				Option.flatMap(flights =>
					pipe(
						flights.sections,
						Array.flatMap(Struct.get('legs')),
						Array.findFirst(leg => leg.id === found.id)
					)
				),
				Option.map(Struct.get('state'))
			)
			const tone = Option.match(state, {onNone: () => colors.inactive, onSome: leg => colors[stateTone(leg.state)]})
			return {
				content: () => passList(h, screen, found.id, found.board, tone),
				controls: controlsOf(h, screen, found.id, found.board),
				lead: LogoTile(h, {symbol: found.board.symbol}),
				read: READY,
				// The pass's headline, as the iPhone's pass leads with it.
				status: Option.getOrUndefined(Option.map(found.board.status, status => legStatus(h, headlineOf(status)))),
				title: found.board.title
			} satisfies ColumnOptions<never>
		}
	})
}
