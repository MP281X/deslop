import {Array, Function, HashSet, Option, Struct} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {facts, headerActions, list} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import type {TripDetail} from './screen.ts'

import {line} from '#flights/shared.ts'
import {detailAction, ticketActions} from '#home/screen.ts'
import {timelineLeg} from '#home/web.ts'
import {ticketContent} from '#tickets/web.ts'

function controlsOf(h: WebHost, screen: TripsScreen, pass: TripDetail) {
	const deletes = Array.map(pass.entries, entry =>
		Control.cases.Command.make({
			...deleteItem(entry.leg.id, {disabled: screen.pending}),
			label: pass.entries.length === 1 ? 'Delete' : `Delete ${entry.leg.number}`
		})
	)
	return headerActions(h, {
		actions: [
			...(Array.isReadonlyArrayNonEmpty(screen.tickets) ? [detailAction(screen)] : []),
			...(!screen.details && screen.tickets.length > 1 && Option.isSome(screen.ticket)
				? [
						Control.cases.Menu.make({
							id: 'tickets',
							items: ticketActions(screen),
							label: 'Choose a ticket',
							symbol: Option.some('ticket')
						})
					]
				: []),
			...(screen.local || screen.stale
				? []
				: [Control.cases.Menu.make({id: 'more', items: deletes, label: 'More', symbol: Option.some('ellipsis')})])
		],
		choose: screen.legAction
	} satisfies ToolbarOptions)
}

function unavailable(read: PaneRead) {
	return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
}

export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable(LOADING)
			if (screen.missing) return unavailable(PaneRead.Failed({message: 'Not found', retry: false}))
			return unavailable(
				PaneRead.Failed({message: 'Share a booking email, PDF or Wallet pass to Trips.', retry: false})
			)
		},
		onSome: found => {
			if (!screen.details) {
				return {
					content: () => ticketContent(h, screen),
					controls: controlsOf(h, screen, found.board),
					read: READY,
					subtitle: Option.exists(screen.ticket, Struct.get('saved')) ? 'Saved offline' : undefined,
					title: Option.match(screen.ticket, {onNone: Function.constant('Choose a ticket'), onSome: doc => doc.label})
				} satisfies ColumnOptions<never>
			}
			const expanded = HashSet.fromIterable(screen.expandedStops)
			const extraFacts = [
				...Array.map(found.board.details, fact => ({label: fact.label, symbol: fact.symbol, value: fact.value})),
				...Array.map(found.board.trackLinks, link => ({
					label: 'Live tracker',
					symbol: 'bus' as const,
					value: h.a
						.key(link.id)
						.class('trips-link')
						.attrs({href: link.url, rel: 'noreferrer', target: '_blank', title: link.subtitle})
						.children(link.name, Icon(h, 'arrow.up.right', 14))
				})),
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
			]
			return {
				content: () =>
					list(h, {
						key: `day:${found.id}`,
						rows: [
							h.div
								.key('timeline')
								.class('trips-card')
								.attrs({'data-past': found.board.past ? '' : undefined})
								.children(
									Array.map(found.board.entries, entry =>
										timelineLeg(h, entry.leg, {
											expandedStops: HashSet.has(expanded, entry.leg.id),
											...(screen.local || screen.stale || screen.pending ? {} : {onDelete: screen.legAction}),
											onToggleStops: screen.toggleStops
										})
									)
								),
							Array.isReadonlyArrayNonEmpty(extraFacts) &&
								h.div
									.key('extra')
									.class('trips-extra')
									.children(facts(h, 'facts', extraFacts))
						]
					}),
				controls: controlsOf(h, screen, found.board),
				read: READY,
				title: found.board.title
			} satisfies ColumnOptions<never>
		}
	})
}
