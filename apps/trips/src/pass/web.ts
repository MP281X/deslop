import {Array, Function, Option, String, Struct} from 'effect'

import type {View} from 'effect/ui'

import {NOT_FOUND, STATUS} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import {LOADING, READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {Toolbar} from '@deslop/components/web/controls'
import {Block, ExternalLink, Facts, Section, Stack, Wrap} from '@deslop/components/web/detail'
import type {FactOptions} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Chip} from '@deslop/components/web/status'

import type {TripsScreen} from '#app'

import {line} from '#flights/shared.ts'
import {TRIPS_WORDS} from '#home/screen.ts'
import {dayTimeline} from '#home/web.ts'
import {ticketBlock} from '#tickets/web.ts'

function unavailable(read: PaneRead, content: () => View.Input<never> = Function.constUndefined) {
	return {content, read, title: ''} satisfies PaneOptions<never>
}

// The open day: its legs down one rail, what else the booking says, and the open leg's ticket, all in one place.
export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable(LOADING)
			// A missing day is a quiet state rather than a failure; with no trips the list beside already says so.
			if (screen.missing) return unavailable(READY, () => Empty(h, {symbol: 'doc.text', title: NOT_FOUND}))
			return unavailable(READY)
		},
		onSome: found => {
			const day = Option.flatMap(screen.itinerary, Struct.get('selected'))
			const facts = [
				...Array.map(found.board.details, fact => ({label: fact.label, symbol: fact.symbol, value: fact.value})),
				...Array.map(found.board.trackLinks, link => ({
					label: 'Live tracker',
					symbol: 'bus' as const,
					value: ExternalLink(h, {href: link.url, title: link.subtitle})
						.key(link.id)
						.children(link.name, Icon(h, 'arrow.up.right', 14))
				})),
				...Array.match(found.board.travellers, {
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
			// Only a live board deletes: a saved one may no longer hold what it shows.
			const live = Option.liftPredicate(found.board, () => !screen.local && !screen.stale)
			// The open leg's Delete sits in its bar, where the palette finds it; on a day of several legs, each also has its own on the rail.
			const open = Option.flatMap(live, board =>
				Option.flatMap(screen.defaultId, id => Array.findFirst(board.entries, entry => entry.leg.id === id))
			)
			return {
				content: () => [
					Block(h, {key: `day:${found.id}`}).children(
						dayTimeline(h, Array.map(found.board.entries, Struct.get('leg')), {
							expanded: screen.expandedStops,
							// A day of one leg deletes it from the bar alone; a day of several gives each its own.
							...(Option.isSome(live) && found.board.entries.length > 1 && {onDelete: screen.legAction}),
							onToggleStops: screen.toggleStops
						})
					),
					Array.isReadonlyArrayNonEmpty(facts) &&
						Section(h, {body: Facts(h, 'facts', facts), key: 'facts', label: 'Booking'}),
					ticketBlock(h, screen)
				],
				controls: Toolbar(h, {
					actions: Option.match(open, {
						onNone: () => [],
						onSome: entry => [
							// Another delete still running does not hold this one: deletes queue behind each other.
							Control.cases.Command.make({
								destructive: true,
								disabled: false,
								id: entry.leg.id,
								label: `Delete ${entry.leg.number}`,
								symbol: Option.some('trash')
							})
						]
					}),
					choose: screen.legAction
				} satisfies ToolbarOptions),
				read: READY,
				subtitle: Option.getOrUndefined(Option.map(day, Struct.get('route'))),
				title: found.board.title
			} satisfies PaneOptions<never>
		}
	})
}
