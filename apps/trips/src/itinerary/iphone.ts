import type {Native} from '@effect/ui-native'

import {Array, Boolean, Filter, Function, Layer, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, RowOptions, Selection} from '@deslop/components/model'
import {spotlight} from '@deslop/components/native/spotlight'
import {colors, styles} from '@deslop/components/styles'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import type {TripsScreen} from '#app'
import {layerTrips} from '#reads'

import {ACROSS, COLUMN, present, when} from './shared.ts'

import {TripsReads} from '#board/screen.ts'
import {routeOf} from '#flights/shared.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {flightDestination} from '#itinerary/screen.ts'
import type {FlightRow, Itinerary} from '#itinerary/screen.ts'
import {heroStatus} from '#pass/screen.ts'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>

export function dot(host: PhoneHost, ui: PhoneUi, colour: string) {
	return ui.view(host, {decorative: true, style: {...styles.dot, backgroundColor: colour}}, [])
}

// A flight remains selectable and deletable whichever way the directory draws it.
export function flightRow(
	host: PhoneHost,
	ui: PhoneUi,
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
	} satisfies RowOptions<PhoneLeaf>)
}

export function section(host: PhoneHost, ui: PhoneUi, title: string, rows: readonly PhoneLeaf[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice(host: PhoneHost, ui: PhoneUi, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// What the list shows: the next step large on a narrow list, a section for each trip and for the past, and the way to the airport; on the open Duo a section for each day.
export function itineraryRows(
	host: PhoneHost,
	ui: PhoneUi,
	screen: TripsScreen,
	list: Itinerary,
	options: {activeId: Selection['id']; compact: boolean; wide: boolean}
) {
	function rows(items: readonly (FlightRow & {inbound?: string | Absent})[]) {
		return Array.map(items, row =>
			flightRow(host, ui, screen, row, {
				...(options.activeId !== undefined && {activeId: options.activeId}),
				canDelete: !screen.local,
				wide: options.wide
			})
		)
	}
	if (options.compact) {
		return Array.map(list.directory, group =>
			ui.view(host, {key: group.name}, [section(host, ui, group.name, rows(group.rows))])
		)
	}
	return [
		// A step said large: its label, its value with what it was struck through, and how long is left.
		...present(Boolean.match(options.wide, {onFalse: () => list.hero, onTrue: Function.constUndefined}), hero =>
			ui.view(host, {style: {...COLUMN, gap: 4, paddingBlock: 12, paddingInline: 6}}, [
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
					ui.view(host, {style: {...ACROSS, flex: 1, justifyContent: 'flex-end'}}, [
						ui.text(host, styles.line, hero.right)
					])
				])
			])
		),
		...Array.map(list.trips, (trip, index) =>
			ui.view(host, {key: `${index}`}, [section(host, ui, trip.name, rows(trip.rows))])
		),
		...present(list.airport, found =>
			section(host, ui, '', [
				...rows([found]),
				...Boolean.match(options.activeId !== undefined && screen.board?.toAirport === true, {
					onFalse: () => travelNotice(host, ui, screen),
					onTrue: Array.empty
				})
			])
		),
		...when(!list.coming, () =>
			ui.view(host, {style: {paddingBlock: 12, paddingInline: 6}}, [ui.caption(host, 'No upcoming flights')])
		),
		...when(Array.isReadonlyArrayNonEmpty(list.past), () =>
			ui.view(host, {key: 'past'}, [section(host, ui, 'Past', rows(list.past))])
		)
	]
}

// The Duo's rail takes the flight's own actions: the airport links, and what the airport menu and More hold under one More.
export function flightRail<C>(options: ListOptions<C>): ListOptions<C> {
	const list = {...options.list, leading: undefined}
	if (options.detail?.toolbar === undefined) return {...options, list}
	const [links, travel] = pipe(
		options.detail.toolbar.actions,
		Array.flatMap(action =>
			Boolean.match(action.id === 'airport', {onFalse: Array.empty, onTrue: () => action.menu ?? []})
		),
		Array.partition(Filter.fromPredicate(item => item.id === 'ride' || item.id === 'directions'))
	)
	const overflow = [
		...travel,
		...Array.flatMap(options.detail.toolbar.actions, action =>
			Boolean.match(action.id === 'more', {onFalse: Array.empty, onTrue: () => action.menu ?? []})
		)
	]
	return {
		...options,
		detail: {
			...options.detail,
			toolbar: {
				...options.detail.toolbar,
				actions: [
					...Array.filter(options.detail.toolbar.actions, action => action.id !== 'airport' && action.id !== 'more'),
					...Array.map(links, item => ({
						...item,
						symbol: Boolean.match(item.id === 'ride', {
							onFalse: Function.constant('location' as const),
							onTrue: Function.constant('car' as const)
						})
					})),
					...Array.match(overflow, {
						onEmpty: Array.empty,
						onNonEmpty: menu => [{id: 'more', label: 'More', menu, symbol: 'ellipsis' as const}]
					})
				]
			}
		},
		list
	}
}

// Spotlight finds each flight by its route, and opens it.
export const indexed = Layer.provideMerge(
	spotlight(
		TripsRoute,
		Shell,
		isDeniedCause,
		TripsReads.useSync(reads => get => {
			const owner = get(reads.owner)
			if (owner === undefined) return undefined
			return get(reads.boardAtoms(owner))
		}),
		board =>
			Array.map(board.flights, flight => ({id: TripsRoute.print(flightRoute(flight.id)), title: routeOf(flight)}))
	),
	layerTrips
)
