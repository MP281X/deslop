import {Array, Option, String} from 'effect'

import {countOf, noneOf} from '@deslop/components/format'
import {Button} from '@deslop/components/web/controls'
import {Block, BlockLabel, Facts} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {Summary} from './mcp.ts'
import {PLACE_WORDS} from './shared.ts'

import {MODE_GLYPHS} from '#day/shared.ts'
import {dayTimeline} from '#home/web.ts'
import type {Itinerary} from '#itinerary/screen.ts'

const CHANGED_DATE = {label: 'Date', width: '112px'} satisfies ColumnOptions
// The route and what changed on it, side by side while they fit and the changes beneath on a narrow reply, so no width drops them.
const CHANGED_ROUTE = {label: 'Route', width: 'minmax(0, 1fr)'} satisfies ColumnOptions

export const ITINERARY: AppUri = 'ui://trips/itinerary'

// A live read that failed: why, and the same press again, in place of the itinerary it could not read.
export function itineraryFailed(h: WebHost, options: {readonly expanded: boolean; readonly message: string}) {
	return Notice(h, {
		action: Button(h)
			.attr('data-call', options.expanded ? 'itinerary_legs' : 'itinerary_summary')
			.children('Try again'),
		text: `Couldn’t read the itinerary. ${options.message}`,
		tone: 'error'
	})
}

// The summary the model reads, then the whole itinerary by day only once the reader opens it: the live board is private and read on that press alone.
export function itineraryView(h: WebHost, summary: Summary, board: Option.Option<Itinerary>) {
	return Option.match(summary.next, {
		onNone: () => Empty(h, {symbol: 'airplane', title: noneOf('upcoming trips')}),
		onSome: next => {
			const legs = countOf(summary.coming, 'leg', 'legs')
			return [
				Block(h, {key: 'next'}).children(
					Facts(h, 'next', [
						{label: 'Next', symbol: MODE_GLYPHS[next.mode], value: next.route},
						{label: 'Leaves', value: `${next.date} · ${next.departs}`}
					])
				),
				Array.isReadonlyArrayNonEmpty(summary.changed) &&
					Block(h, {flush: true, key: 'changed', label: 'Changed'}).children(
						BlockLabel(h, {count: summary.changed.length, label: 'Changed'}),
						Table(h, {
							columns: [CHANGED_DATE, CHANGED_ROUTE],
							key: 'changed',
							label: 'Changed legs',
							rows: Array.map(summary.changed, (leg, index) =>
								TableRow(h, {key: `${index}`, wrap: true}).children(
									Cell(h, CHANGED_DATE).children(Text(h, {text: leg.date})),
									Cell(h, CHANGED_ROUTE, {name: true}).children(
										Text(h, {text: leg.route}),
										Text(h, {text: Array.join(leg.changes, ' · '), tone: 'warning'})
									)
								)
							)
						})
					),
				...Option.match(board, {
					onNone: () => [],
					onSome: flights => [
						...Option.toArray(Option.map(flights.notice, text => Notice(h, {text, tone: 'warning'}))),
						...Array.map(flights.upcoming, day =>
							Block(h, {key: day.id, label: day.title}).children(
								BlockLabel(h, {
									label: PLACE_WORDS.day(day),
									trailing: String.isNonEmpty(day.duration) ? day.duration : undefined
								}),
								dayTimeline(h, day.legs)
							)
						)
					]
				}),
				Block(h, {key: 'more'}).children(
					Button(h)
						.attr('data-call', Option.isSome(board) ? 'itinerary_summary' : 'itinerary_legs')
						.children(Option.isSome(board) ? 'Hide live itinerary' : `Show live itinerary · ${legs}`)
				)
			]
		}
	})
}

export const itineraryResource = layerMcpView({name: 'Itinerary', tool: 'show_itinerary', uri: ITINERARY})
