import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, RowOptions, Selection} from '@deslop/components/model'
import {colors, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {ACROSS, COLUMN, present, when} from './shared.ts'
import type {Hero} from './shared.ts'

import {flightDestination} from '#itinerary/screen.ts'
import type {FlightRow, Itinerary} from '#itinerary/screen.ts'
import {heroStatus} from '#pass/screen.ts'

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = Components<WebHost, WebLeaf, View.Content<never>>

export function dot(host: WebHost, ui: WebUi, colour: string) {
	return ui.view(host, {decorative: true, style: {...styles.dot, backgroundColor: colour}}, [])
}

// A flight remains selectable and deletable whichever way the directory draws it.
export function flightRow(
	host: WebHost,
	ui: WebUi,
	screen: TripsScreen,
	row: FlightRow & {inbound?: string | Absent},
	options: {wide: boolean; activeId?: string; canDelete?: boolean}
) {
	const destination = flightDestination(screen.selection, row)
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
		...(destination !== undefined && {select: (el, event) => destination.press(el, event)})
	} satisfies RowOptions<WebLeaf>)
}

export function travelNotice(host: WebHost, ui: WebUi, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// A step said large: its label, its value with what it was struck through, and how long is left.
export function figure(
	host: WebHost,
	ui: WebUi,
	hero: Hero,
	padding: {block: number; inline: number},
	note?: string,
	after: readonly WebLeaf[] = []
) {
	return ui.view(host, {style: {...COLUMN, gap: 4, paddingBlock: padding.block, paddingInline: padding.inline}}, [
		ui.view(host, {style: styles.titleLine}, [
			...present(heroStatus(hero), found => dot(host, ui, colors[found])),
			ui.text(host, styles.line, hero.label)
		]),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', flexWrap: 'wrap', gap: 8}}, [
			ui.text(
				host,
				{
					color: colors.ink,
					fontSize: 34,
					fontWeight: '700',
					lineHeight: 40,
					opacity: Boolean.match(hero.pending, {onFalse: Function.constant(1), onTrue: Function.constant(0.55)})
				},
				hero.value
			),
			...present(Option.getOrUndefined(hero.was), was =>
				ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)
			),
			ui.view(host, {style: {...ACROSS, flex: 1, justifyContent: 'flex-end'}}, [ui.text(host, styles.line, hero.right)])
		]),
		...present(note, text => ui.text(host, styles.line, text)),
		...after
	])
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
