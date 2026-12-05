import {Array, Boolean} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, RowOptions, Selection} from '@deslop/components/model'
import {styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {ACROSS, when} from './shared.ts'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {selectFlight} from '#itinerary/screen.ts'
import type {FlightRow, Itinerary} from '#itinerary/screen.ts'

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = Components<WebHost, WebLeaf, View.Content<never>>

// A flight remains selectable and deletable whichever way the directory draws it.
export function flightRow(
	host: WebHost,
	ui: WebUi,
	screen: TripsScreen,
	row: FlightRow & {inbound?: string | Absent},
	options: {wide: boolean; activeId?: string; canDelete?: boolean; connection?: boolean}
) {
	const title = Boolean.match(options.wide, {onFalse: () => row.item.title, onTrue: () => row.short ?? row.item.title})
	return ui.row(host, {
		item: {...row.item, title},
		...(row.moved !== undefined && {
			trailing: ui.view(host, {style: {...ACROSS, gap: 6}}, [
				ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, row.moved.was),
				ui.text(host, styles.line, row.moved.current)
			])
		}),
		active: row.target !== undefined && row.target === options.activeId,
		...(row.target !== undefined &&
			options.canDelete === true && {
				actions: {
					choose: screen.requestDelete,
					items: [deleteItem(row.target, screen.pending)],
					label: title,
					swipe: row.target
				}
			}),
		muted: row.muted,
		...(row.inbound !== undefined && {status: {label: row.inbound, presentation: 'led', tone: 'warning'}}),
		...(row.glyph !== undefined && {
			cover: ui.chip(host, {problem: row.item.problem?.status === 'error', symbol: row.glyph})
		}),
		...(row.target !== undefined && {
			href: TripsRoute.print(flightRoute(row.target)),
			select: selectFlight(screen, row.target, options.connection === true)
		})
	} satisfies RowOptions<WebLeaf>)
}

export function section(host: WebHost, ui: WebUi, title: string, rows: readonly WebLeaf[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice(host: WebHost, ui: WebUi, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// What the list shows: a section for each day, past flights last.
export function itineraryRows(
	host: WebHost,
	ui: WebUi,
	screen: TripsScreen,
	list: Itinerary,
	wide: boolean,
	activeId: Selection['id']
) {
	return Array.map(list.directory, group =>
		ui.view(host, {key: group.name}, [
			ui.section(
				host,
				group.name,
				ui.view(
					host,
					{},
					Array.map(group.rows, row =>
						flightRow(host, ui, screen, row, {
							...(activeId !== undefined && {activeId}),
							canDelete: !screen.local,
							wide
						})
					)
				)
			)
		])
	)
}
