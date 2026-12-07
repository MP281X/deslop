import {Array, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, PaneRead, RowOptions, Selection} from '@deslop/components/model'
import {styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {ACROSS} from './shared.ts'

import {MARK} from '#home/screen.ts'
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
	row: FlightRow,
	options: {activeId?: string; canDelete?: boolean; connection?: boolean; wide: boolean}
) {
	const title = options.wide ? Option.getOrElse(row.short, () => row.item.title) : row.item.title
	return ui.row(host, {
		item: {...row.item, title},
		...Option.match(row.moved, {
			onNone: () => ({}),
			onSome: moved => ({
				trailing: ui.view(host, {style: {...ACROSS, gap: 6}}, [
					ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, moved.was),
					ui.text(host, styles.line, moved.current)
				])
			})
		}),
		active: Option.exists(row.target, target => target === options.activeId),
		...pipe(
			row.target,
			Option.filter(() => options.canDelete === true),
			Option.match({
				onNone: () => ({}),
				onSome: target => ({
					actions: {
						choose: screen.requestDelete,
						items: [deleteItem(target, {disabled: screen.pending})],
						label: title,
						swipe: target
					}
				})
			})
		),
		muted: row.muted,
		...Option.match(row.glyph, {
			onNone: () => ({}),
			onSome: glyph => ({
				cover: ui.chip(host, {
					problem: Option.exists(row.item.problem, problem => problem.status === 'error'),
					symbol: glyph
				})
			})
		}),
		...Option.match(row.target, {
			onNone: () => ({}),
			onSome: target => ({
				href: TripsRoute.print(flightRoute(target)),
				select: selectFlight(screen, target, {connection: options.connection === true})
			})
		})
	} satisfies RowOptions<WebLeaf>)
}

export function section(host: WebHost, ui: WebUi, title: string, rows: readonly WebLeaf[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice(host: WebHost, ui: WebUi, screen: TripsScreen) {
	return screen.travelFailed ? [ui.notice(host, 'Couldn’t refresh travel times', Option.some(screen.reload))] : []
}

// What the list shows: a section for each day, past flights last.
export function itineraryRows(
	host: WebHost,
	ui: WebUi,
	screen: TripsScreen,
	list: Itinerary,
	options: {wide: boolean},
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
							...Option.match(activeId, {onNone: () => ({}), onSome: id => ({activeId: id})}),
							canDelete: !screen.local,
							wide: options.wide
						})
					)
				)
			)
		])
	)
}

// What the list says when it holds no flight: how to add one, or that the saved board has none.
export function quietOf(host: WebHost, ui: WebUi, screen: TripsScreen) {
	if (!Option.exists(screen.itinerary, list => !list.coming && Array.isReadonlyArrayEmpty(list.past))) return undefined
	if (screen.local) return ui.message(host, 'No flights in the saved board', [])
	return ui.empty(host, {
		line: 'Paste text or add an image or PDF.',
		mark: MARK,
		press: screen.paste,
		title: 'Add booking'
	})
}

// Whether the list is loading, reads from a saved board or from one that failed to refresh, or is current.
export function listStateOf(screen: TripsScreen): PaneRead {
	if (screen.loading) return {state: 'loading'}
	if (screen.local) return {retry: screen.reload, state: 'stale', text: 'Last known board · Not current'}
	if (screen.stale) return {retry: screen.reload, state: 'stale', text: 'Couldn’t refresh flights'}
	return {state: 'ready'}
}
