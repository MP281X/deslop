import {Array, Function, Option, String, Struct} from 'effect'

import type {View} from 'effect/ui'

import {NOT_FOUND, STATUS} from '@deslop/components/format'
import type {ToolbarOptions} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import {LOADING, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Icon} from '@deslop/components/web'
import {Toolbar} from '@deslop/components/web/controls'
import {Block, ExternalLink, Facts, Section, Stack, Wrap} from '@deslop/components/web/detail'
import type {FactOptions} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Chip} from '@deslop/components/web/status'

import type {TripsScreen} from '#app'

import {deleteActions} from './screen.ts'

import {line} from '#flights/shared.ts'
import {DAY_TITLE} from '#home/screen.ts'
import {dayTimeline} from '#home/web.ts'
import {ticketBlock} from '#tickets/web.ts'

// While the day loads its title is the noun it will name, so the header never stands empty.

function unavailable(read: PaneRead, content: () => View.Input<never> = Function.constUndefined) {
	return {content, read, title: DAY_TITLE} satisfies PaneOptions<never>
}

// The open day: its trains down one rail, what else the booking says, and a row for each ticket, which opens in place.
export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(screen.board, {
		onNone: () => {
			if (screen.loading) return unavailable(LOADING)
			// A missing day is a quiet state rather than a failure; with no trips the list beside already says so.
			if (screen.missing) {
				return unavailable(READY, () =>
					Empty(h, {cause: 'This trip is no longer in Trips.', symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
				)
			}
			return unavailable(READY)
		},
		onSome: board => {
			const day = Option.flatMap(screen.itinerary, Struct.get('selected'))
			const facts = [
				...Array.map(board.details, fact => ({label: fact.label, symbol: fact.symbol, value: fact.value})),
				...Array.map(board.trackLinks, link => ({
					label: 'Live tracker',
					symbol: 'bus' as const,
					value: ExternalLink(h, {href: link.url, title: link.subtitle})
						.key(link.id)
						.children(link.name, Icon(h, 'arrow.up.right', 14))
				})),
				...Array.match(board.travellers, {
					onEmpty: () => [],
					onNonEmpty: travellers => [
						{
							label: 'Travellers',
							symbol: 'chair' as const,
							value: Stack(h).children(
								Array.map(travellers, traveller =>
									Wrap(h)
										.key(traveller.id)
										.children(
											line([
												Option.some(traveller.name),
												traveller.value,
												Option.liftPredicate(traveller.subtitle, String.isNonEmpty)
											]),
											...Option.toArray(Option.map(traveller.status, tone => Chip(h, {label: STATUS.cancelled, tone})))
										)
								)
							)
						}
					]
				})
			] satisfies readonly FactOptions<never>[]
			return {
				// A ticket asked for leads the day, so its code is in view at the gate without scrolling past the journey.
				content: () => [
					screen.ticketChosen && ticketBlock(h, screen),
					Block(h, {key: `day:${board.id}`}).children(dayTimeline(h, Array.map(board.entries, Struct.get('leg')))),
					!screen.ticketChosen && ticketBlock(h, screen),
					Array.isReadonlyArrayNonEmpty(facts) &&
						Section(h, {body: Facts(h, 'facts', facts), key: 'facts', label: 'Booking'})
				],
				// The day's one Delete; only a live board deletes, as a saved one may no longer hold what it shows.
				controls: Toolbar(h, {
					actions: deleteActions(board.entries, {live: !screen.local && !screen.stale}),
					choose: screen.legAction
				} satisfies ToolbarOptions),
				read: READY,
				subtitle: Option.getOrUndefined(
					Option.map(day, found => Array.join(Array.dedupe([found.title, found.date]), ' · '))
				),
				title: Option.match(day, {onNone: Function.constant(DAY_TITLE), onSome: Struct.get('route')})
			} satisfies PaneOptions<never>
		}
	})
}
